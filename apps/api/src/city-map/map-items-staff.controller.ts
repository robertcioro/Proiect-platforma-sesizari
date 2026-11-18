import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { and, desc, eq, gt, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import { RequiresFeature } from '../features/feature.guard.js';
import { fail } from '../appointments/appointment-booking.js';
import { DB } from '../tokens.js';
import { CreateBody, staffView, UpdateBody } from './map-items.js';

const { mapItems } = schema;

const ListQuery = z.object({
  // „current” = în plan sau în desfășurare, plus cele încheiate în ultimele 7 zile; „all” = tot.
  view: z.enum(['current', 'all']).default('current'),
  kind: z.enum(schema.MAP_ITEM_KINDS).optional(),
});

const NOT_FOUND = () => fail(404, 'map_item_not_found', 'Punctul nu a fost găsit.');

/**
 * Harta orașului, pentru personal (operator și admin): avarii, anunțuri, lucrări, investiții,
 * evenimente și obiective. Nu se șterg: se încheie sau se ascund. Totul intră în jurnal.
 */
@Roles('operator', 'admin')
@RequiresFeature('cityMap')
@Controller('staff/map-items')
export class MapItemsStaffController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: ListQuery }) q: z.infer<typeof ListQuery>,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const rows = await tx
        .select()
        .from(mapItems)
        .where(
          and(
            eq(mapItems.institutionId, auth.institutionId),
            q.kind ? eq(mapItems.kind, q.kind) : undefined,
            q.view === 'current'
              ? or(
                  inArray(mapItems.status, ['planned', 'active']),
                  gt(mapItems.updatedAt, sql`now() - interval '7 days'`),
                )
              : undefined,
          ),
        )
        .orderBy(desc(mapItems.updatedAt))
        .limit(1000);
      return rows.map(staffView);
    });
  }

  @Post()
  @HttpCode(201)
  create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: CreateBody }) body: z.infer<typeof CreateBody>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const [row] = await tx
        .insert(mapItems)
        .values({
          institutionId: auth.institutionId,
          kind: body.kind,
          utility: body.kind === 'outage' ? body.utility! : null,
          title: body.title,
          description: body.description ?? null,
          address: body.address ?? null,
          location: { x: body.lng, y: body.lat },
          radiusMeters: body.radiusMeters ?? null,
          status: body.status,
          ...(body.startsAt ? { startsAt: body.startsAt } : {}),
          endsAt: body.endsAt ?? null,
          isPublic: body.isPublic,
          createdBy: auth.userId,
        })
        .returning();
      await this.audit(tx, auth, req, 'map_item.created', row!.id, {
        kind: row!.kind,
        title: row!.title,
      });
      return staffView(row!);
    });
  }

  @Patch(':id')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: UpdateBody }) body: z.infer<typeof UpdateBody>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const current = await this.lock(tx, auth, id);
      if (current.kind === 'outage' && body.utility === null) {
        throw fail(400, 'invalid', 'La avarie alege ce e afectat.');
      }
      if (current.kind !== 'outage' && body.utility) {
        throw fail(400, 'invalid', 'Doar avariile au ce e afectat.');
      }
      const startsAt = body.startsAt ?? current.startsAt;
      const endsAt = body.endsAt === undefined ? current.endsAt : body.endsAt;
      if (endsAt && endsAt <= startsAt) {
        throw fail(400, 'invalid', 'Sfârșitul trebuie să fie după început.');
      }
      const set: Partial<typeof mapItems.$inferInsert> = {
        ...(body.utility ? { utility: body.utility } : {}),
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.address !== undefined ? { address: body.address } : {}),
        ...(body.lat !== undefined ? { location: { x: body.lng!, y: body.lat } } : {}),
        ...(body.radiusMeters !== undefined ? { radiusMeters: body.radiusMeters } : {}),
        ...(body.status ? { status: body.status } : {}),
        ...(body.isPublic !== undefined ? { isPublic: body.isPublic } : {}),
        startsAt,
        endsAt,
        updatedAt: new Date(),
      };
      const [row] = await tx.update(mapItems).set(set).where(eq(mapItems.id, id)).returning();
      const changed = Object.keys(body);
      await this.audit(
        tx,
        auth,
        req,
        body.status === 'done' && current.status !== 'done'
          ? 'map_item.finished'
          : 'map_item.updated',
        id,
        { changed },
      );
      return staffView(row!);
    });
  }

  private async lock(tx: Tx, auth: AuthContext, id: string) {
    const [row] = await tx
      .select()
      .from(mapItems)
      .where(and(eq(mapItems.institutionId, auth.institutionId), eq(mapItems.id, id)))
      .for('update');
    if (!row) throw NOT_FOUND();
    return row;
  }

  private audit(
    tx: Tx,
    auth: AuthContext,
    req: AuthedRequest,
    action: string,
    entityId: string,
    metadata: Record<string, unknown>,
  ) {
    return writeAudit(tx, {
      institutionId: auth.institutionId,
      actorUserId: auth.userId,
      action,
      entityType: 'map_item',
      entityId,
      metadata,
      ipAddress: req.ip ?? null,
    });
  }
}
