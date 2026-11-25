import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { eq } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import { DB } from '../tokens.js';
import { normalizePhone } from '../reports/phone.js';
import { maskEmail, PrivacyService, readPrivacy, type Who } from './privacy.service.js';
import { RequireRecentAuth } from '../auth/recent-auth.guard.js';

const SettingsBody = z.object({
  dpoName: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().max(120).nullable(),
  ),
  dpoEmail: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.email().max(254).nullable(),
  ),
  retentionMonths: z.number().int().min(6).max(60),
});
const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
/** Cererea cetățeanului: după email și/sau telefon (telefonul, la sesizările primite de funcționar). */
const WhoBody = z
  .object({
    email: z.preprocess(emptyToUndefined, z.email().max(254).optional()),
    phone: z.preprocess(emptyToUndefined, z.string().trim().max(30).optional()),
  })
  .refine((b) => b.email || b.phone, { message: 'Scrie emailul sau telefonul.', path: ['email'] });
type WhoInput = z.infer<typeof WhoBody>;

/** Emailul (fără majuscule) și telefonul (normalizat, ca la înregistrare). */
function who(body: WhoInput): Who {
  const phone = body.phone ? normalizePhone(body.phone) : null;
  if (body.phone && !phone) {
    throw new BadRequestException({
      code: 'invalid_phone',
      message: 'Numărul de telefon nu pare corect.',
    });
  }
  return { email: body.email ? body.email.trim().toLowerCase() : null, phone };
}

/** În jurnal: doar ultimele 3 cifre ale telefonului. */
const maskPhone = (phone: string) => `…${phone.slice(-3)}`;

/** Date personale: setările instituției și cererile cetățenilor (acces, ștergere). Doar adminul. */
@Roles('admin')
@Controller('admin/privacy')
export class PrivacyController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly privacy: PrivacyService,
  ) {}

  @Get()
  get(@CurrentAuth() auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, (tx) =>
      this.privacy.settings(tx, auth.institutionId),
    );
  }

  @Put()
  update(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: SettingsBody }) body: z.infer<typeof SettingsBody>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const [row] = await tx
        .select({ settings: schema.institutions.settings })
        .from(schema.institutions)
        .where(eq(schema.institutions.id, auth.institutionId));
      const settings = { ...((row?.settings ?? {}) as Record<string, unknown>), privacy: body };
      await tx
        .update(schema.institutions)
        .set({ settings, updatedAt: new Date() })
        .where(eq(schema.institutions.id, auth.institutionId));
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'privacy.settings_updated',
        entityType: 'institution',
        entityId: auth.institutionId,
        metadata: { retentionMonths: body.retentionMonths },
        ipAddress: req.ip ?? null,
      });
      return readPrivacy(settings);
    });
  }

  /** Ce date avem despre un email (înainte de export sau ștergere). */
  @Post('lookup')
  @HttpCode(200)
  lookup(@CurrentAuth() auth: AuthContext, @Body({ schema: WhoBody }) body: WhoInput) {
    const person = who(body);
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const data = await this.privacy.exportFor(tx, auth.institutionId, person);
      return {
        reports: data.reports.map((r) => ({
          code: r.code,
          createdAt: r.createdAt,
          status: r.status,
          category: r.category,
        })),
        supported: data.supported,
        appointments: data.appointments.map((a) => ({
          code: a.code,
          service: a.service,
          startsAt: a.startsAt,
          status: a.status,
        })),
      };
    });
  }

  /** Dreptul de acces: toate datele despre acel email, ca fișier (JSON). */
  @RequireRecentAuth()
  @Post('export')
  @HttpCode(200)
  async export(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: WhoBody }) body: WhoInput,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const person = who(body);
    const data = await withTenant(this.db, auth.institutionId, async (tx) => {
      const d = await this.privacy.exportFor(tx, auth.institutionId, person);
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'privacy.data_exported',
        entityType: 'citizen',
        metadata: {
          email: person.email ? maskEmail(person.email) : null,
          phone: person.phone ? maskPhone(person.phone) : null,
          reports: d.reports.length,
          appointments: d.appointments.length,
        },
        ipAddress: req.ip ?? null,
      });
      return d;
    });
    res.setHeader('Content-Disposition', 'attachment; filename="date-personale.json"');
    res.setHeader('Cache-Control', 'private, no-store');
    return { exportedAt: new Date().toISOString(), ...data };
  }

  /** Dreptul la ștergere: datele personale dispar; sesizările rămân, anonime. */
  @RequireRecentAuth()
  @Post('erase')
  @HttpCode(200)
  async erase(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: WhoBody }) body: WhoInput,
    @Req() req: AuthedRequest,
  ) {
    const person = who(body);
    const result = await withTenant(this.db, auth.institutionId, async (tx) => {
      const r = await this.privacy.eraseFor(tx, auth.institutionId, person);
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'privacy.data_erased',
        entityType: 'citizen',
        metadata: {
          email: person.email ? maskEmail(person.email) : null,
          phone: person.phone ? maskPhone(person.phone) : null,
          reports: r.reports,
          supported: r.supported,
          appointments: r.appointments,
          photos: r.photoKeys.length,
        },
        ipAddress: req.ip ?? null,
      });
      return r;
    });
    await this.privacy.deleteFiles(result.photoKeys);
    return {
      reports: result.reports,
      supported: result.supported,
      appointments: result.appointments,
      photos: result.photoKeys.length,
    };
  }
}
