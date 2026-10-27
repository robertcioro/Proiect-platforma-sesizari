import { Body, ConflictException, Controller, Get, Inject, Put, Req } from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import { currentYearInRomania } from '../public/report-code.js';
import { DB } from '../tokens.js';
import { RequiresFeature } from '../features/feature.guard.js';
import { RequireRecentAuth } from '../auth/recent-auth.guard.js';

const { registrationCounters } = schema;

const NextNumberBody = z.object({ nextNumber: z.number().int().min(1).max(9_999_999) });

/**
 * Registrul de intrare al instituției (numărul de înregistrare oficial): adminul vede următorul
 * număr al anului și îl poate muta înainte (ex. după numerele date deja pe hârtie), niciodată
 * înapoi, ca să nu existe două sesizări cu același număr.
 */
@RequiresFeature('registry')
@Roles('admin')
@Controller('admin/registry')
export class RegistryController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  get(@CurrentAuth() auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, (tx) => this.view(tx, auth.institutionId));
  }

  @RequireRecentAuth()
  @Put()
  set(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: NextNumberBody }) body: z.infer<typeof NextNumberBody>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const current = await this.view(tx, auth.institutionId);
      if (body.nextNumber < current.nextNumber) {
        throw new ConflictException({
          code: 'registry_backwards',
          message: `Numărul poate doar să crească (următorul este ${current.nextNumber}).`,
          nextNumber: current.nextNumber,
        });
      }
      await tx
        .insert(registrationCounters)
        .values({
          institutionId: auth.institutionId,
          year: current.year,
          lastNumber: body.nextNumber - 1,
        })
        .onConflictDoUpdate({
          target: [registrationCounters.institutionId, registrationCounters.year],
          set: { lastNumber: body.nextNumber - 1 },
        });
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'registry.next_number_set',
        entityType: 'institution',
        entityId: auth.institutionId,
        metadata: { year: current.year, from: current.nextNumber, to: body.nextNumber },
        ipAddress: req.ip ?? null,
      });
      return this.view(tx, auth.institutionId);
    });
  }

  private async view(tx: Tx, institutionId: string) {
    const year = currentYearInRomania();
    const [row] = await tx
      .select({ lastNumber: registrationCounters.lastNumber })
      .from(registrationCounters)
      .where(
        and(
          eq(registrationCounters.institutionId, institutionId),
          eq(registrationCounters.year, year),
        ),
      )
      .for('update');
    const last = row?.lastNumber ?? 0;
    return { year, lastNumber: last, nextNumber: last + 1 };
  }
}
