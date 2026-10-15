import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { and, asc, count, eq, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import type { AppConfig } from '../config.js';
import { invitationMessage, twoFactorResetMessage } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB } from '../tokens.js';

const { users, departments, sessions, userInvitations, institutions } = schema;

const INVITATION_DAYS = 7;
const Id = z.uuid();
const Role = z.enum(['operator', 'field_worker', 'admin']);

const CreateUserBody = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.email().max(254),
  role: Role,
  departmentId: z.preprocess((v) => (v === '' ? null : v), z.uuid().nullable().optional()),
});

const UpdateUserBody = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    role: Role.optional(),
    departmentId: z.preprocess((v) => (v === '' ? null : v), z.uuid().nullable().optional()),
    isActive: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: 'Nimic de modificat.' });

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Utilizatorii instituției: doar adminul. */
@Roles('admin')
@Controller('admin/users')
export class AdminUsersController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifier: Notifier,
  ) {}

  @Get()
  list(@CurrentAuth() auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const rows = await tx
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
          departmentId: users.departmentId,
          departmentName: departments.name,
          isActive: users.isActive,
          hasPassword: sql<boolean>`${users.passwordHash} IS NOT NULL`,
          has2fa: sql<boolean>`${users.totpEnabledAt} IS NOT NULL`,
          lockedUntil: users.lockedUntil,
          lastLoginAt: users.lastLoginAt,
        })
        .from(users)
        .leftJoin(departments, eq(departments.id, users.departmentId))
        .where(eq(users.institutionId, auth.institutionId))
        .orderBy(asc(users.name));
      const now = Date.now();
      return rows.map((u) => ({
        ...u,
        isLocked: u.lockedUntil !== null && u.lockedUntil.getTime() > now,
        // Contul așteaptă ca persoana să-și aleagă parola din invitație.
        invitationPending: !u.hasPassword,
        isMe: u.id === auth.userId,
      }));
    });
  }

  @Post()
  @HttpCode(201)
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: CreateUserBody }) body: z.infer<typeof CreateUserBody>,
    @Req() req: AuthedRequest,
  ) {
    const email = body.email.trim().toLowerCase();
    let created: { userId: string; token: string; institution: string };
    try {
      created = await withTenant(this.db, auth.institutionId, async (tx) => {
        if (body.departmentId) await this.requireDepartment(tx, auth, body.departmentId);
        const [u] = await tx
          .insert(users)
          .values({
            institutionId: auth.institutionId,
            role: body.role,
            name: body.name,
            email,
            departmentId: body.departmentId ?? null,
          })
          .returning({ id: users.id });
        const token = await this.newInvitation(tx, auth, u!.id);
        await this.audit(tx, auth, 'user.created', u!.id, req, { role: body.role });
        return { userId: u!.id, token, institution: await this.institutionName(tx, auth) };
      });
    } catch (e) {
      // Emailul e unic pe toată platforma (login fără ambiguitate).
      if (isUniqueViolation(e)) {
        throw new ConflictException({
          code: 'email_taken',
          message: 'Există deja un cont cu acest email.',
        });
      }
      throw e;
    }
    await this.sendInvitation(
      auth,
      created.userId,
      email,
      body.name,
      created.institution,
      created.token,
    );
    return { id: created.userId };
  }

  @Patch(':id')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: UpdateUserBody }) body: z.infer<typeof UpdateUserBody>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const target = await this.load(tx, auth, id);
      // Adminul nu își poate scoate singur drepturile sau contul (ar rămâne blocat afară).
      if (id === auth.userId && ((body.role && body.role !== 'admin') || body.isActive === false)) {
        throw new ConflictException({
          code: 'cannot_change_self',
          message: 'Nu îți poți schimba propriul rol și nici nu îți poți dezactiva contul.',
        });
      }
      const losesAdmin =
        target.role === 'admin' &&
        target.isActive &&
        ((body.role !== undefined && body.role !== 'admin') || body.isActive === false);
      if (losesAdmin) {
        const [others] = await tx
          .select({ n: count() })
          .from(users)
          .where(
            and(
              eq(users.institutionId, auth.institutionId),
              eq(users.role, 'admin'),
              eq(users.isActive, true),
              ne(users.id, id),
            ),
          );
        if ((others?.n ?? 0) === 0) {
          throw new ConflictException({
            code: 'last_admin',
            message: 'Instituția trebuie să aibă cel puțin un administrator activ.',
          });
        }
      }
      if (body.departmentId) await this.requireDepartment(tx, auth, body.departmentId);

      await tx
        .update(users)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.role !== undefined ? { role: body.role } : {}),
          ...(body.departmentId !== undefined ? { departmentId: body.departmentId } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(users.id, id), eq(users.institutionId, auth.institutionId)));
      // Dezactivat sau cu alt rol: sesiunile vechi se închid (se reautentifică, dacă mai are acces).
      if (body.isActive === false || (body.role !== undefined && body.role !== target.role)) {
        await this.revokeSessions(tx, auth, id);
      }
      await this.audit(tx, auth, 'user.updated', id, req, {
        changes: Object.keys(body),
        ...(body.role ? { role: body.role } : {}),
        ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
      });
      return { status: 'ok' };
    });
  }

  /** Resetarea 2FA: pentru cine și-a pierdut telefonul. La următorul login scanează un cod QR nou. */
  @Post(':id/reset-2fa')
  @HttpCode(200)
  async reset2fa(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Req() req: AuthedRequest,
  ) {
    const target = await withTenant(this.db, auth.institutionId, async (tx) => {
      const t = await this.load(tx, auth, id);
      await tx
        .update(users)
        .set({
          totpSecretEnc: null,
          totpPendingSecretEnc: null,
          totpEnabledAt: null,
          totpLastUsedStep: null,
          updatedAt: new Date(),
        })
        .where(and(eq(users.id, id), eq(users.institutionId, auth.institutionId)));
      await this.revokeSessions(tx, auth, id);
      await this.audit(tx, auth, 'user.2fa_reset', id, req);
      return t;
    });
    await this.notifier.send(
      { institutionId: auth.institutionId, reportId: null, kind: 'user_2fa_reset' },
      twoFactorResetMessage({
        to: target.email,
        name: target.name,
        product: this.config.productName,
        loginUrl: `${this.config.staffBaseUrl}/login`,
      }),
    );
    return { status: 'ok' };
  }

  /** Deblocare după prea multe încercări greșite. */
  @Post(':id/unlock')
  @HttpCode(200)
  unlock(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      await this.load(tx, auth, id);
      await tx
        .update(users)
        .set({ failedLoginCount: 0, lockedUntil: null, updatedAt: new Date() })
        .where(and(eq(users.id, id), eq(users.institutionId, auth.institutionId)));
      await this.audit(tx, auth, 'user.unlocked', id, req);
      return { status: 'ok' };
    });
  }

  /** Retrimite invitația (doar pentru conturi care nu și-au ales încă parola). */
  @Post(':id/resend-invitation')
  @HttpCode(200)
  async resend(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Req() req: AuthedRequest,
  ) {
    const r = await withTenant(this.db, auth.institutionId, async (tx) => {
      const t = await this.load(tx, auth, id);
      if (t.hasPassword) {
        throw new ConflictException({
          code: 'already_active',
          message: 'Persoana și-a ales deja parola; nu mai are nevoie de invitație.',
        });
      }
      const token = await this.newInvitation(tx, auth, id);
      await this.audit(tx, auth, 'user.invitation_resent', id, req);
      return { ...t, token, institution: await this.institutionName(tx, auth) };
    });
    await this.sendInvitation(auth, id, r.email, r.name, r.institution, r.token);
    return { status: 'ok' };
  }

  // ---------- detalii interne ----------

  private async load(tx: Tx, auth: AuthContext, id: string) {
    const [u] = await tx
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        isActive: users.isActive,
        hasPassword: sql<boolean>`${users.passwordHash} IS NOT NULL`,
      })
      .from(users)
      .where(and(eq(users.id, id), eq(users.institutionId, auth.institutionId)));
    if (!u) throw new NotFoundException({ code: 'not_found', message: 'Utilizatorul nu există.' });
    return u;
  }

  private async requireDepartment(tx: Tx, auth: AuthContext, departmentId: string) {
    const [d] = await tx
      .select({ id: departments.id })
      .from(departments)
      .where(
        and(eq(departments.id, departmentId), eq(departments.institutionId, auth.institutionId)),
      );
    if (!d)
      throw new BadRequestException({
        code: 'invalid_department',
        message: 'Departamentul nu există.',
      });
  }

  private async newInvitation(tx: Tx, auth: AuthContext, userId: string): Promise<string> {
    // O singură invitație valabilă: cele vechi se anulează.
    await tx
      .update(userInvitations)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(userInvitations.userId, userId),
          isNull(userInvitations.usedAt),
          isNull(userInvitations.revokedAt),
        ),
      );
    const token = randomBytes(32).toString('base64url');
    await tx.insert(userInvitations).values({
      institutionId: auth.institutionId,
      userId,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + INVITATION_DAYS * 86_400_000),
      createdBy: auth.userId,
    });
    return token;
  }

  private async sendInvitation(
    auth: AuthContext,
    _userId: string,
    email: string,
    name: string,
    institution: string,
    token: string,
  ) {
    await this.notifier.send(
      { institutionId: auth.institutionId, reportId: null, kind: 'user_invitation' },
      invitationMessage({
        to: email,
        name,
        institution,
        url: `${this.config.staffBaseUrl}/invitatie/${token}`,
        product: this.config.productName,
      }),
    );
  }

  private async institutionName(tx: Tx, auth: AuthContext) {
    const [i] = await tx
      .select({ name: institutions.name })
      .from(institutions)
      .where(eq(institutions.id, auth.institutionId));
    return i!.name;
  }

  private async revokeSessions(tx: Tx, auth: AuthContext, userId: string) {
    await tx
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(sessions.userId, userId),
          eq(sessions.institutionId, auth.institutionId),
          isNull(sessions.revokedAt),
        ),
      );
  }

  private audit(
    tx: Tx,
    auth: AuthContext,
    action: string,
    userId: string,
    req: AuthedRequest,
    metadata = {},
  ) {
    return writeAudit(tx, {
      institutionId: auth.institutionId,
      actorUserId: auth.userId,
      action,
      entityType: 'user',
      entityId: userId,
      metadata,
      ipAddress: req.ip ?? null,
    });
  }
}

function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } };
  return err.code === '23505' || err.cause?.code === '23505';
}
