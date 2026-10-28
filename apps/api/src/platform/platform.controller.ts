import {
  ConflictException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import {
  DEFAULT_CATEGORIES,
  DEFAULT_TEMPLATES,
  schema,
  switchTenant,
  withTenant,
  type Db,
  type Tx,
} from '@sesizo/db';
import { FEATURES, PLATFORM_INSTITUTION_ID, resolveFeatures, type Features } from '@sesizo/shared';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { createInvitedUser } from '../admin/invitations.js';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import type { AppConfig } from '../config.js';
import { invitationMessage } from '../mail/emails.js';
import { readFeatures } from '../features/features.service.js';
import { MapCenterBody, requirePlatform, Slug, uniqueConstraint } from './platform-common.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB } from '../tokens.js';
import { RequireRecentAuth } from '../auth/recent-auth.guard.js';
import { SecurityAlerts } from '../auth/security-alerts.service.js';

const FeaturesBody = z.object({
  features: z.partialRecord(z.enum(FEATURES), z.boolean()),
});

const Person = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.email().max(254),
});

const CreateInstitutionBody = z.object({
  name: z.string().trim().min(3).max(120),
  slug: Slug,
  map: MapCenterBody,
  admin: Person,
});

/** Partea proprietarului platformei: instituțiile (primăriile) care folosesc platforma. */
@Roles('super_admin')
@Controller('platform')
export class PlatformController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifier: Notifier,
    private readonly alerts: SecurityAlerts,
  ) {}

  @Get('institutions')
  list(@CurrentAuth() auth: AuthContext) {
    return withTenant(this.db, PLATFORM_INSTITUTION_ID, async (tx) => {
      requirePlatform(auth);
      const rows = await tx.execute<{
        id: string;
        slug: string;
        name: string;
        is_listed: boolean;
        suspended_at: Date | null;
        created_at: Date;
        staff_count: number;
        admin_count: number;
        reports_this_month: number;
        last_report_at: Date | null;
        last_login_at: Date | null;
      }>(sql`select * from platform_list_institutions()`);
      // Funcțiile fiecărei instituții (citite din contextul ei).
      const features = new Map<string, Features>();
      const draft = new Map<string, { launchedAt: Date | null; step: number }>();
      for (const r of rows) {
        await switchTenant(tx, r.id);
        features.set(r.id, await readFeatures(tx, r.id));
        const [i] = await tx
          .select({
            launchedAt: schema.institutions.launchedAt,
            settings: schema.institutions.settings,
          })
          .from(schema.institutions)
          .where(eq(schema.institutions.id, r.id));
        const step = (i?.settings as { onboarding?: { step?: number } } | null)?.onboarding?.step;
        draft.set(r.id, { launchedAt: i?.launchedAt ?? null, step: step ?? 1 });
      }
      return rows.map((r) => ({
        features: features.get(r.id)!,
        // NULL = în pregătire (asistentul „Implementează primărie nouă”, pasul onboardingStep).
        launchedAt: draft.get(r.id)!.launchedAt,
        onboardingStep: draft.get(r.id)!.step,
        id: r.id,
        slug: r.slug,
        name: r.name,
        isListed: r.is_listed,
        suspendedAt: r.suspended_at,
        createdAt: r.created_at,
        staffCount: r.staff_count,
        adminCount: r.admin_count,
        reportsThisMonth: r.reports_this_month,
        lastReportAt: r.last_report_at,
        lastLoginAt: r.last_login_at,
      }));
    });
  }

  /**
   * Instituție nouă, totul într-o singură tranzacție: instituția, categoriile și
   * răspunsurile de pornire, primul admin (cu invitație). Apoi emailul de invitație.
   */
  @RequireRecentAuth()
  @Post('institutions')
  @HttpCode(201)
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: CreateInstitutionBody }) body: z.infer<typeof CreateInstitutionBody>,
    @Req() req: AuthedRequest,
  ) {
    requirePlatform(auth);
    const email = body.admin.email.trim().toLowerCase();
    let created: { id: string; userId: string; token: string };
    try {
      created = await withTenant(this.db, PLATFORM_INSTITUTION_ID, async (tx) => {
        const [row] = await tx.execute<{ id: string }>(
          sql`select platform_create_institution(${body.slug}, ${body.name}, ${JSON.stringify({ map: body.map })}::jsonb) as id`,
        );
        const id = row!.id;
        await writeAudit(tx, {
          institutionId: PLATFORM_INSTITUTION_ID,
          actorUserId: auth.userId,
          action: 'platform.institution_created',
          entityType: 'institution',
          entityId: id,
          metadata: { slug: body.slug, name: body.name, adminEmail: email },
          ipAddress: req.ip ?? null,
        });

        // De aici, în contextul noii instituții (RLS obișnuit).
        await switchTenant(tx, id);
        await this.seedDefaults(tx, id);
        const { userId, token } = await createInvitedUser(tx, {
          institutionId: id,
          role: 'admin',
          name: body.admin.name,
          email,
          createdBy: auth.userId,
        });
        await writeAudit(tx, {
          institutionId: id,
          actorUserId: auth.userId,
          action: 'institution.created',
          entityType: 'institution',
          entityId: id,
          metadata: { by: 'platform', adminUserId: userId },
          ipAddress: req.ip ?? null,
        });
        // Crearea rapidă (fără asistent): instituția e publică imediat.
        await switchTenant(tx, PLATFORM_INSTITUTION_ID);
        await tx.execute(sql`select platform_launch_institution(${id})`);
        return { id, userId, token };
      });
    } catch (e) {
      const constraint = uniqueConstraint(e);
      if (constraint?.includes('slug')) {
        throw new ConflictException({
          code: 'slug_taken',
          message: 'Adresa este deja folosită de altă instituție.',
        });
      }
      if (constraint?.includes('email')) {
        throw new ConflictException({
          code: 'email_taken',
          message: 'Există deja un cont cu acest email.',
        });
      }
      throw e;
    }
    await this.sendInvitation(created.id, email, body.admin.name, body.name, created.token);
    await this.alerts.platformAction(auth.userId, created.id, 'instituție nouă');
    return { id: created.id };
  }

  /** Încă un admin pentru o instituție (ex. primul a plecat sau nu și-a activat contul). */
  @RequireRecentAuth()
  @Post('institutions/:id/admins')
  @HttpCode(201)
  async inviteAdmin(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: Person }) body: z.infer<typeof Person>,
    @Req() req: AuthedRequest,
  ) {
    requirePlatform(auth);
    if (id === PLATFORM_INSTITUTION_ID) throw new NotFoundException();
    const email = body.email.trim().toLowerCase();
    let created: { name: string; token: string };
    try {
      created = await withTenant(this.db, id, async (tx) => {
        const [inst] = await tx
          .select({ name: schema.institutions.name })
          .from(schema.institutions)
          .where(sql`${schema.institutions.id} = ${id}`);
        if (!inst) throw new NotFoundException({ code: 'not_found', message: 'Nu există.' });
        const { userId, token } = await createInvitedUser(tx, {
          institutionId: id,
          role: 'admin',
          name: body.name,
          email,
          createdBy: auth.userId,
        });
        await writeAudit(tx, {
          institutionId: id,
          actorUserId: auth.userId,
          action: 'user.created',
          entityType: 'user',
          entityId: userId,
          metadata: { role: 'admin', by: 'platform' },
          ipAddress: req.ip ?? null,
        });
        await switchTenant(tx, PLATFORM_INSTITUTION_ID);
        await writeAudit(tx, {
          institutionId: PLATFORM_INSTITUTION_ID,
          actorUserId: auth.userId,
          action: 'platform.admin_invited',
          entityType: 'institution',
          entityId: id,
          metadata: { email },
          ipAddress: req.ip ?? null,
        });
        return { name: inst.name, token };
      });
    } catch (e) {
      if (uniqueConstraint(e)?.includes('email')) {
        throw new ConflictException({
          code: 'email_taken',
          message: 'Există deja un cont cu acest email.',
        });
      }
      throw e;
    }
    await this.sendInvitation(id, email, body.name, created.name, created.token);
    await this.alerts.platformAction(auth.userId, id, `admin nou invitat (${email})`);
    return { status: 'invited' };
  }

  /**
   * Suspendă (ex. contract încheiat) sau reactivează o instituție. La suspendare: dispare din
   * portal, personalul e scos din aplicație și nu se mai poate autentifica. Datele rămân.
   */
  @RequireRecentAuth()
  @Post('institutions/:id/suspend')
  @HttpCode(200)
  suspend(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Req() req: AuthedRequest,
  ) {
    return this.setSuspended(auth, id, true, req);
  }

  @RequireRecentAuth()
  @Post('institutions/:id/reactivate')
  @HttpCode(200)
  reactivate(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Req() req: AuthedRequest,
  ) {
    return this.setSuspended(auth, id, false, req);
  }

  /**
   * Pornește/oprește funcții pentru o instituție. Oprirea echipei din teren scoate executanții
   * din aplicație (conturile rămân; merg din nou la repornire). Totul se notează în jurnal.
   */
  @RequireRecentAuth()
  @Put('institutions/:id/features')
  @HttpCode(200)
  async setFeatures(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: FeaturesBody }) body: z.infer<typeof FeaturesBody>,
    @Req() req: AuthedRequest,
  ) {
    requirePlatform(auth);
    if (id === PLATFORM_INSTITUTION_ID) throw new NotFoundException();
    const result = await withTenant(this.db, PLATFORM_INSTITUTION_ID, async (tx) => {
      const features = resolveFeatures(body.features);
      const [row] = await tx.execute<{ f: unknown }>(
        sql`select platform_set_features(${id}, ${JSON.stringify(features)}::jsonb) as f`,
      );
      if (!row?.f) throw new NotFoundException({ code: 'not_found', message: 'Nu există.' });
      const off = FEATURES.filter((k) => !features[k]);
      await writeAudit(tx, {
        institutionId: PLATFORM_INSTITUTION_ID,
        actorUserId: auth.userId,
        action: 'platform.institution.features_set',
        entityType: 'institution',
        entityId: id,
        metadata: { off },
        ipAddress: req.ip ?? null,
      });
      await switchTenant(tx, id);
      if (!features.fieldTeam) {
        await tx
          .update(schema.sessions)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(schema.sessions.institutionId, id),
              isNull(schema.sessions.revokedAt),
              inArray(
                schema.sessions.userId,
                tx
                  .select({ id: schema.users.id })
                  .from(schema.users)
                  .where(
                    and(eq(schema.users.institutionId, id), eq(schema.users.role, 'field_worker')),
                  ),
              ),
            ),
          );
      }
      // Și în jurnalul instituției: adminii ei văd cine și când.
      await writeAudit(tx, {
        institutionId: id,
        actorUserId: auth.userId,
        action: 'institution.features_set',
        entityType: 'institution',
        entityId: id,
        metadata: { by: 'platform', off },
        ipAddress: req.ip ?? null,
      });
      return features;
    });
    await this.alerts.platformAction(auth.userId, id, 'funcții schimbate');
    return result;
  }

  private async setSuspended(
    auth: AuthContext,
    id: string,
    suspended: boolean,
    req: AuthedRequest,
  ) {
    requirePlatform(auth);
    if (id === PLATFORM_INSTITUTION_ID) throw new NotFoundException();
    await withTenant(this.db, PLATFORM_INSTITUTION_ID, async (tx) => {
      const [row] = await tx.execute<{ ok: boolean }>(
        sql`select platform_set_suspended(${id}, ${suspended}) as ok`,
      );
      if (!row?.ok) throw new NotFoundException({ code: 'not_found', message: 'Nu există.' });
      const action = suspended ? 'institution.suspended' : 'institution.reactivated';
      await writeAudit(tx, {
        institutionId: PLATFORM_INSTITUTION_ID,
        actorUserId: auth.userId,
        action: `platform.${action}`,
        entityType: 'institution',
        entityId: id,
        ipAddress: req.ip ?? null,
      });
      // Și în jurnalul instituției: adminii ei văd cine și când.
      await switchTenant(tx, id);
      await writeAudit(tx, {
        institutionId: id,
        actorUserId: auth.userId,
        action,
        entityType: 'institution',
        entityId: id,
        metadata: { by: 'platform' },
        ipAddress: req.ip ?? null,
      });
    });
    await this.alerts.platformAction(
      auth.userId,
      id,
      suspended ? 'instituție suspendată' : 'instituție reactivată',
    );
    return { status: suspended ? 'suspended' : 'active' };
  }

  private async seedDefaults(tx: Tx, institutionId: string) {
    await tx.insert(schema.categories).values(
      DEFAULT_CATEGORIES.map((c, i) => ({
        institutionId,
        name: c.name,
        examples: c.examples,
        slaHours: c.slaHours,
        position: i,
      })),
    );
    await tx.insert(schema.responseTemplates).values(
      DEFAULT_TEMPLATES.map((t, i) => ({
        institutionId,
        title: t.title,
        body: t.body,
        position: i,
      })),
    );
  }

  private async sendInvitation(
    institutionId: string,
    email: string,
    name: string,
    institution: string,
    token: string,
  ) {
    await this.notifier.send(
      { institutionId, reportId: null, kind: 'user_invitation' },
      invitationMessage({
        to: email,
        name,
        institution,
        url: `${this.config.staffBaseUrl}/invitatie/${token}`,
        product: this.config.productName,
      }),
    );
  }
}
