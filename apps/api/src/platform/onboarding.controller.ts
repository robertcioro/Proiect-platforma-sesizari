import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  DEFAULT_TEMPLATES,
  INSTITUTION_TYPES,
  schema,
  STRUCTURE_BY_TYPE,
  switchTenant,
  withTenant,
  type Db,
  type Tx,
} from '@sesizo/db';
import {
  checkBrandColor,
  darken,
  HEX_COLOR,
  MIN_CONTRAST,
  PLATFORM_INSTITUTION_ID,
  STAFF_ROLES,
} from '@sesizo/shared';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import { newInvitation } from '../admin/invitations.js';
import { loadBranding, type StoredBranding } from '../admin/branding.controller.js';
import { InvalidLogoError, LOGO_MAX_BYTES, processLogo } from '../admin/logo.js';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import type { AppConfig } from '../config.js';
import { readFeatures, roleAllowed } from '../features/features.service.js';
import { invitationMessage } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { SecurityAlerts } from '../auth/security-alerts.service.js';
import { readPrivacy } from '../privacy/privacy.service.js';
import { currentYearInRomania } from '../public/report-code.js';
import { brandingStorageKey, type FileStorage } from '../storage/storage.js';
import { CONFIG, DB, STORAGE } from '../tokens.js';
import { MapCenterBody, requirePlatform, Slug, uniqueConstraint } from './platform-common.js';
import { RequireRecentAuth } from '../auth/recent-auth.guard.js';

const { institutions, categories, departments, responseTemplates, users, registrationCounters } =
  schema;

/** Pașii asistentului (1–7); progresul se păstrează în institutions.settings.onboarding. */
export const ONBOARDING_STEPS = 7;
// Rolurile pe care le poate avea echipa unei instituții (fără super-admin).
const TEAM_ROLES = STAFF_ROLES.filter((r) => r !== 'super_admin') as [string, ...string[]];

const CreateBody = z.object({
  name: z.string().trim().min(3).max(120),
  slug: Slug,
  map: MapCenterBody,
});
const BasicsBody = z.object({
  name: z.string().trim().min(3).max(120),
  map: MapCenterBody,
  // null = culorile implicite ale platformei.
  actionColor: z.string().regex(HEX_COLOR).nullable(),
});
const StructureBody = z.object({
  type: z.enum(INSTITUTION_TYPES),
  items: z
    .array(
      z.object({
        category: z.string().trim().min(2).max(80),
        examples: z.string().trim().max(200).default(''),
        slaHours: z.number().int().min(1).max(720),
        department: z.string().trim().min(2).max(120),
      }),
    )
    .min(1)
    .max(30),
});
const RegistryBody = z.object({ nextNumber: z.number().int().min(1).max(9_999_999) });
const PrivacyBody = z.object({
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
const PersonBody = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.email().max(254),
  role: z.enum(TEAM_ROLES),
  department: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().trim().max(120).optional(),
  ),
});
const StepBody = z.object({ step: z.number().int().min(1).max(ONBOARDING_STEPS) });
const Id = z.uuid();

const ALREADY_LAUNCHED = {
  code: 'already_launched',
  message: 'Instituția a fost deja lansată: de acum o administrează adminul ei.',
};

interface Settings {
  map?: { lat: number; lng: number; zoom: number };
  onboarding?: { step?: number; type?: string };
  privacy?: unknown;
  [k: string]: unknown;
}

/**
 * „Implementează primărie nouă”: proprietarul platformei configurează o instituție pas cu pas.
 * Instituția stă „în pregătire” (ascunsă, fără invitații trimise) până la „Lansează”.
 * Totul se face în contextul instituției (RLS obișnuit) și se notează în jurnalul ei.
 */
@Roles('super_admin')
@Controller('platform/onboarding')
export class OnboardingController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(STORAGE) private readonly storage: FileStorage,
    private readonly notifier: Notifier,
    private readonly alerts: SecurityAlerts,
  ) {}

  /** Pasul 1: instituția nouă, „în pregătire”. */
  @Post()
  @HttpCode(201)
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: CreateBody }) body: z.infer<typeof CreateBody>,
    @Req() req: AuthedRequest,
  ) {
    requirePlatform(auth);
    try {
      const id = await withTenant(this.db, PLATFORM_INSTITUTION_ID, async (tx) => {
        const settings: Settings = { map: body.map, onboarding: { step: 2 } };
        const [row] = await tx.execute<{ id: string }>(
          sql`select platform_create_institution(${body.slug}, ${body.name}, ${JSON.stringify(settings)}::jsonb) as id`,
        );
        const newId = row!.id;
        await writeAudit(tx, {
          institutionId: PLATFORM_INSTITUTION_ID,
          actorUserId: auth.userId,
          action: 'platform.institution_draft_created',
          entityType: 'institution',
          entityId: newId,
          metadata: { slug: body.slug, name: body.name },
          ipAddress: req.ip ?? null,
        });
        await switchTenant(tx, newId);
        await this.audit(tx, auth, newId, 'institution.created', req, {
          by: 'platform',
          draft: true,
        });
        return newId;
      });
      return { id };
    } catch (e) {
      if (uniqueConstraint(e)?.includes('slug')) {
        throw new ConflictException({
          code: 'slug_taken',
          message: 'Adresa este deja folosită de altă instituție.',
        });
      }
      throw e;
    }
  }

  /** Structurile propuse pe tip de instituție (pasul 2 le arată și le lasă de modificat). */
  @Get('templates')
  templates(@CurrentAuth() auth: AuthContext) {
    requirePlatform(auth);
    return STRUCTURE_BY_TYPE;
  }

  /** Tot ce a fost configurat (pentru a relua asistentul de unde a rămas). */
  @Get(':id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', { schema: Id }) id: string) {
    requirePlatform(auth);
    return withTenant(this.db, this.target(id), (tx) => this.state(tx, id));
  }

  @Put(':id/basics')
  basics(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: BasicsBody }) body: z.infer<typeof BasicsBody>,
    @Req() req: AuthedRequest,
  ) {
    requirePlatform(auth);
    const color = body.actionColor?.toLowerCase() ?? null;
    if (color) {
      const check = checkBrandColor(color);
      if (!check.ok) {
        throw new BadRequestException({
          code: 'low_contrast',
          message: `Culoarea are contrast prea mic (${check.contrast}:1; minimum ${MIN_CONTRAST}:1). Alege o nuanță mai închisă.`,
        });
      }
    }
    return withTenant(this.db, this.target(id), async (tx) => {
      const inst = await this.load(tx, id);
      const branding: StoredBranding = { ...(inst.branding as StoredBranding) };
      if (color) {
        branding.actionColor = color;
        branding.actionHoverColor = darken(color);
      } else {
        delete branding.actionColor;
        delete branding.actionHoverColor;
      }
      await tx
        .update(institutions)
        .set({
          name: body.name,
          settings: { ...inst.settings, map: body.map },
          branding,
          updatedAt: new Date(),
        })
        .where(eq(institutions.id, id));
      await this.audit(tx, auth, id, 'institution.basics_updated', req, { color });
      return this.state(tx, id);
    });
  }

  /** Stema (aceleași reguli ca la admin: PNG/JPEG/WebP, max. 1 MB, salvată ca PNG). */
  @Put(':id/logo')
  @UseInterceptors(
    FileInterceptor('logo', { limits: { fileSize: LOGO_MAX_BYTES, files: 1, fields: 0 } }),
  )
  async logo(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @Req() req: AuthedRequest,
  ) {
    requirePlatform(auth);
    if (!file) {
      throw new BadRequestException({ code: 'invalid_logo', message: 'Alege un fișier imagine.' });
    }
    let logo: Awaited<ReturnType<typeof processLogo>>;
    try {
      logo = await processLogo(file.buffer);
    } catch (e) {
      if (e instanceof InvalidLogoError) {
        throw new BadRequestException({ code: 'invalid_logo', message: e.message });
      }
      throw e;
    }
    // Instituția trebuie să existe înainte de a scrie fișierul.
    await withTenant(this.db, this.target(id), (tx) => this.load(tx, id));
    const key = brandingStorageKey(id, randomUUID());
    await this.storage.put(key, logo.data);
    return withTenant(this.db, id, async (tx) => {
      const current = await loadBranding(tx, id);
      const next: StoredBranding = {
        ...current,
        logo: {
          key,
          version: (current.logo?.version ?? 0) + 1,
          width: logo.width,
          height: logo.height,
        },
      };
      await tx
        .update(institutions)
        .set({ branding: next, updatedAt: new Date() })
        .where(eq(institutions.id, id));
      await this.audit(tx, auth, id, 'institution.logo_updated', req, {
        width: logo.width,
        height: logo.height,
      });
      return this.state(tx, id);
    });
  }

  /** Previzualizarea stemei (instituția nu e încă publică, deci nici stema ei). */
  @Get(':id/logo')
  async logoFile(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    requirePlatform(auth);
    const branding = await withTenant(this.db, this.target(id), (tx) => loadBranding(tx, id));
    if (!branding.logo) throw new NotFoundException({ code: 'not_found', message: 'Fără stemă.' });
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(await this.storage.get(branding.logo.key), { type: 'image/png' });
  }

  /** Pasul 2: categoriile, fiecare cu departamentul ei (înlocuiesc structura, doar înainte de lansare). */
  @Put(':id/structure')
  structure(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: StructureBody }) body: z.infer<typeof StructureBody>,
    @Req() req: AuthedRequest,
  ) {
    requirePlatform(auth);
    return withTenant(this.db, this.target(id), async (tx) => {
      const inst = await this.load(tx, id);
      if (inst.launchedAt) throw new ConflictException(ALREADY_LAUNCHED);
      // Conturile din echipă își pierd departamentul (se va alege din nou).
      await tx.update(users).set({ departmentId: null }).where(eq(users.institutionId, id));
      await tx.delete(categories).where(eq(categories.institutionId, id));
      await tx.delete(departments).where(eq(departments.institutionId, id));
      const names = [...new Set(body.items.map((i) => i.department))];
      const deps = await tx
        .insert(departments)
        .values(names.map((name) => ({ institutionId: id, name })))
        .returning({ id: departments.id, name: departments.name });
      const depId = new Map(deps.map((d) => [d.name, d.id]));
      await tx.insert(categories).values(
        body.items.map((item, i) => ({
          institutionId: id,
          name: item.category,
          examples: item.examples || null,
          slaHours: item.slaHours,
          position: i,
          defaultDepartmentId: depId.get(item.department)!,
        })),
      );
      const [tpl] = await tx
        .select({ id: responseTemplates.id })
        .from(responseTemplates)
        .where(eq(responseTemplates.institutionId, id))
        .limit(1);
      if (!tpl) {
        await tx.insert(responseTemplates).values(
          DEFAULT_TEMPLATES.map((t, i) => ({
            institutionId: id,
            title: t.title,
            body: t.body,
            position: i,
          })),
        );
      }
      await this.saveSettings(tx, id, {
        ...inst.settings,
        onboarding: { ...inst.settings.onboarding, type: body.type },
      });
      await this.audit(tx, auth, id, 'institution.structure_set', req, {
        type: body.type,
        categories: body.items.length,
        departments: names.length,
      });
      return this.state(tx, id);
    });
  }

  /** Pasul 4: de la ce număr continuă registrul anul acesta. */
  @Put(':id/registry')
  registry(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: RegistryBody }) body: z.infer<typeof RegistryBody>,
    @Req() req: AuthedRequest,
  ) {
    requirePlatform(auth);
    return withTenant(this.db, this.target(id), async (tx) => {
      const inst = await this.load(tx, id);
      if (inst.launchedAt) throw new ConflictException(ALREADY_LAUNCHED);
      const year = currentYearInRomania();
      await tx
        .insert(registrationCounters)
        .values({ institutionId: id, year, lastNumber: body.nextNumber - 1 })
        .onConflictDoUpdate({
          target: [registrationCounters.institutionId, registrationCounters.year],
          set: { lastNumber: body.nextNumber - 1 },
        });
      await this.audit(tx, auth, id, 'registry.next_number_set', req, {
        year,
        to: body.nextNumber,
      });
      return this.state(tx, id);
    });
  }

  /** Pasul 5: persoana pentru date personale și păstrarea emailurilor. */
  @Put(':id/privacy')
  privacy(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: PrivacyBody }) body: z.infer<typeof PrivacyBody>,
    @Req() req: AuthedRequest,
  ) {
    requirePlatform(auth);
    return withTenant(this.db, this.target(id), async (tx) => {
      const inst = await this.load(tx, id);
      await this.saveSettings(tx, id, { ...inst.settings, privacy: body });
      await this.audit(tx, auth, id, 'privacy.settings_updated', req, {
        retentionMonths: body.retentionMonths,
      });
      return this.state(tx, id);
    });
  }

  /** Pasul 6: o persoană în echipă. Invitația pleacă abia la lansare. */
  @Post(':id/people')
  @HttpCode(201)
  async addPerson(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: PersonBody }) body: z.infer<typeof PersonBody>,
    @Req() req: AuthedRequest,
  ) {
    requirePlatform(auth);
    try {
      return await withTenant(this.db, this.target(id), async (tx) => {
        const inst = await this.load(tx, id);
        if (inst.launchedAt) throw new ConflictException(ALREADY_LAUNCHED);
        const role = body.role as (typeof STAFF_ROLES)[number];
        if (!roleAllowed(role, await readFeatures(tx, id))) {
          throw new BadRequestException({
            code: 'role_disabled',
            message: 'Rolul nu este disponibil.',
          });
        }
        let departmentId: string | null = null;
        if (body.department) {
          const [dep] = await tx
            .select({ id: departments.id })
            .from(departments)
            .where(and(eq(departments.institutionId, id), eq(departments.name, body.department)));
          if (!dep) {
            throw new BadRequestException({
              code: 'invalid_department',
              message: 'Departamentul nu există.',
            });
          }
          departmentId = dep.id;
        }
        const [u] = await tx
          .insert(users)
          .values({
            institutionId: id,
            role,
            name: body.name,
            email: body.email.trim().toLowerCase(),
            departmentId,
          })
          .returning({ id: users.id });
        await this.audit(tx, auth, id, 'user.created', req, { role, by: 'platform' }, u!.id);
        return this.state(tx, id);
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
  }

  @Delete(':id/people/:userId')
  @HttpCode(200)
  removePerson(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Param('userId', { schema: Id }) userId: string,
    @Req() req: AuthedRequest,
  ) {
    requirePlatform(auth);
    return withTenant(this.db, this.target(id), async (tx) => {
      const inst = await this.load(tx, id);
      if (inst.launchedAt) throw new ConflictException(ALREADY_LAUNCHED);
      // Doar conturi care nu au fost încă folosite (fără parolă) – înainte de lansare, toate.
      const removed = await tx
        .delete(users)
        .where(and(eq(users.id, userId), eq(users.institutionId, id), isNull(users.passwordHash)))
        .returning({ id: users.id });
      if (!removed.length)
        throw new NotFoundException({ code: 'not_found', message: 'Nu există.' });
      await this.audit(tx, auth, id, 'user.removed', req, { by: 'platform' }, userId);
      return this.state(tx, id);
    });
  }

  /** Pasul la care a rămas asistentul (pentru reluare). */
  @Put(':id/step')
  step(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: StepBody }) body: z.infer<typeof StepBody>,
  ) {
    requirePlatform(auth);
    return withTenant(this.db, this.target(id), async (tx) => {
      const inst = await this.load(tx, id);
      await this.saveSettings(tx, id, {
        ...inst.settings,
        onboarding: { ...inst.settings.onboarding, step: body.step },
      });
      return { step: body.step };
    });
  }

  /**
   * Pasul 7: lansarea. Instituția devine publică, iar fiecare persoană din echipă primește
   * invitația (link pentru parolă, 7 zile). Cere cel puțin un admin și o categorie.
   */
  @RequireRecentAuth()
  @Post(':id/launch')
  @HttpCode(200)
  async launch(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Req() req: AuthedRequest,
  ) {
    requirePlatform(auth);
    const { name, invites } = await withTenant(this.db, this.target(id), async (tx) => {
      const inst = await this.load(tx, id);
      if (inst.launchedAt) throw new ConflictException(ALREADY_LAUNCHED);
      const state = await this.state(tx, id);
      const missing = [
        ...(state.people.some((p) => p.role === 'admin') ? [] : ['admin']),
        ...(state.categories.length > 0 ? [] : ['categories']),
      ];
      if (missing.length) {
        throw new BadRequestException({
          code: 'not_ready',
          message: 'Mai lipsesc: un administrator și/sau categoriile.',
          missing,
        });
      }
      const invites: Array<{ email: string; name: string; token: string }> = [];
      for (const p of state.people.filter((x) => !x.active)) {
        const token = await newInvitation(tx, {
          institutionId: id,
          userId: p.id,
          createdBy: auth.userId,
        });
        invites.push({ email: p.email, name: p.name, token });
      }
      await this.saveSettings(tx, id, {
        ...inst.settings,
        onboarding: { ...inst.settings.onboarding, step: ONBOARDING_STEPS },
      });
      await this.audit(tx, auth, id, 'institution.launched', req, {
        by: 'platform',
        invitations: invites.length,
      });
      await switchTenant(tx, PLATFORM_INSTITUTION_ID);
      await tx.execute(sql`select platform_launch_institution(${id})`);
      await writeAudit(tx, {
        institutionId: PLATFORM_INSTITUTION_ID,
        actorUserId: auth.userId,
        action: 'platform.institution_launched',
        entityType: 'institution',
        entityId: id,
        metadata: { invitations: invites.length },
        ipAddress: req.ip ?? null,
      });
      return { name: inst.name, invites };
    });
    for (const p of invites) {
      await this.notifier.send(
        { institutionId: id, reportId: null, kind: 'user_invitation' },
        invitationMessage({
          to: p.email,
          name: p.name,
          institution: name,
          url: `${this.config.staffBaseUrl}/invitatie/${p.token}`,
          product: this.config.productName,
        }),
      );
    }
    await this.alerts.platformAction(auth.userId, id, 'instituție lansată');
    return { status: 'launched', invitations: invites.length };
  }

  // ---------- ajutătoare ----------

  /** Instituția țintă: niciodată „Platformă” însăși. */
  private target(id: string): string {
    if (id === PLATFORM_INSTITUTION_ID) throw new NotFoundException();
    return id;
  }

  private async load(tx: Tx, id: string) {
    const [inst] = await tx
      .select({
        name: institutions.name,
        slug: institutions.slug,
        settings: institutions.settings,
        branding: institutions.branding,
        launchedAt: institutions.launchedAt,
      })
      .from(institutions)
      .where(eq(institutions.id, id));
    if (!inst) throw new NotFoundException({ code: 'not_found', message: 'Nu există.' });
    return { ...inst, settings: (inst.settings ?? {}) as Settings };
  }

  private async saveSettings(tx: Tx, id: string, settings: Settings) {
    await tx
      .update(institutions)
      .set({ settings, updatedAt: new Date() })
      .where(eq(institutions.id, id));
  }

  private audit(
    tx: Tx,
    auth: AuthContext,
    institutionId: string,
    action: string,
    req: AuthedRequest,
    metadata: Record<string, unknown>,
    entityId = institutionId,
  ) {
    return writeAudit(tx, {
      institutionId,
      actorUserId: auth.userId,
      action,
      entityType: action.startsWith('user.') ? 'user' : 'institution',
      entityId,
      metadata,
      ipAddress: req.ip ?? null,
    });
  }

  private async state(tx: Tx, id: string) {
    const inst = await this.load(tx, id);
    const deps = await tx
      .select({ id: departments.id, name: departments.name })
      .from(departments)
      .where(eq(departments.institutionId, id))
      .orderBy(asc(departments.name));
    const depName = new Map(deps.map((d) => [d.id, d.name]));
    const cats = await tx
      .select({
        name: categories.name,
        examples: categories.examples,
        slaHours: categories.slaHours,
        departmentId: categories.defaultDepartmentId,
      })
      .from(categories)
      .where(eq(categories.institutionId, id))
      .orderBy(asc(categories.position), asc(categories.name));
    const people = await tx
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        departmentId: users.departmentId,
        hasPassword: sql<boolean>`${users.passwordHash} IS NOT NULL`,
      })
      .from(users)
      .where(and(eq(users.institutionId, id), eq(users.isSupport, false)))
      .orderBy(asc(users.name));
    const [counter] = await tx
      .select({ last: registrationCounters.lastNumber })
      .from(registrationCounters)
      .where(
        and(
          eq(registrationCounters.institutionId, id),
          eq(registrationCounters.year, currentYearInRomania()),
        ),
      );
    const branding = (inst.branding ?? {}) as StoredBranding;
    return {
      id,
      name: inst.name,
      slug: inst.slug,
      launchedAt: inst.launchedAt,
      step: inst.settings.onboarding?.step ?? 1,
      type: inst.settings.onboarding?.type ?? null,
      map: inst.settings.map ?? null,
      actionColor: branding.actionColor ?? null,
      logoVersion: branding.logo?.version ?? null,
      categories: cats.map((c) => ({
        category: c.name,
        examples: c.examples ?? '',
        slaHours: c.slaHours,
        department: c.departmentId ? (depName.get(c.departmentId) ?? '') : '',
      })),
      departments: deps.map((d) => d.name),
      features: await readFeatures(tx, id),
      nextRegistrationNumber: (counter?.last ?? 0) + 1,
      privacy: readPrivacy(inst.settings),
      people: people.map((p) => ({
        id: p.id,
        name: p.name,
        email: p.email,
        role: p.role,
        department: p.departmentId ? (depName.get(p.departmentId) ?? null) : null,
        // A intrat deja în cont (a primit invitația și și-a ales parola).
        active: p.hasPassword,
      })),
    };
  }
}
