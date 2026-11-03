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
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import { schema, verifyPassword, withTenant, type Db, type Tx } from '@sesizo/db';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { isUniqueViolation } from '../admin/invitations.js';
import { writeAudit } from '../audit.js';
import type { AppConfig } from '../config.js';
import { emailChangeConfirmMessage, emailChangedMessage } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { maskEmail } from '../privacy/privacy.service.js';
import { CONFIG, DB } from '../tokens.js';
import type { AuthContext, AuthedRequest } from './auth.types.js';
import { CurrentAuth, Public } from './decorators.js';
import { PASSWORD_MAX_LENGTH } from './password-policy.js';

const { users, sessions, userInvitations, emailChanges } = schema;

/** Cât e valabil linkul de confirmare a adresei noi. */
export const EMAIL_CHANGE_HOURS = 24;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const TokenParam = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** Telefon opțional: cifre, spații și semnele obișnuite; gol = fără telefon. */
const Phone = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  z
    .string()
    .trim()
    .regex(/^\+?[0-9][0-9 ()./-]{5,22}$/)
    .nullable(),
);
const ProfileBody = z
  .object({ name: z.string().trim().min(2).max(120).optional(), phone: Phone.optional() })
  .refine((b) => b.name !== undefined || b.phone !== undefined, { message: 'Nimic de modificat.' });

const EmailBody = z.object({
  newEmail: z.email().max(254),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

const INVALID_LINK = {
  code: 'email_change_invalid',
  message: 'Linkul nu mai este valabil. Cere din nou schimbarea emailului din „Contul meu”.',
};

/**
 * „Contul meu”: persoana își schimbă singură numele, telefonul și emailul. Emailul (adresa de
 * intrare și de resetare a parolei) cere parola actuală și se schimbă doar după confirmarea
 * adresei noi; adresa veche primește un anunț.
 */
@UseGuards(ThrottlerGuard)
@SkipThrottle({ reports: true, verify: true })
@Controller('auth')
export class AccountController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifier: Notifier,
  ) {}

  @Patch('account')
  updateProfile(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: ProfileBody }) body: z.infer<typeof ProfileBody>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      await this.requireOwnAccount(tx, auth);
      await tx
        .update(users)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.phone !== undefined ? { phone: body.phone } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(users.id, auth.userId), eq(users.institutionId, auth.institutionId)));
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'user.profile_updated',
        entityType: 'user',
        entityId: auth.userId,
        metadata: { changes: Object.keys(body) },
        ipAddress: req.ip ?? null,
      });
      return { status: 'ok' };
    });
  }

  /** Cererea de schimbare: parola actuală + adresa nouă; linkul pleacă pe adresa nouă. */
  @Post('account/email')
  @HttpCode(202)
  async requestEmailChange(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: EmailBody }) body: z.infer<typeof EmailBody>,
    @Req() req: AuthedRequest,
  ) {
    const newEmail = body.newEmail.trim().toLowerCase();
    const sent = await withTenant(this.db, auth.institutionId, async (tx) => {
      const u = await this.requireOwnAccount(tx, auth);
      if (!u.passwordHash || !(await verifyPassword(u.passwordHash, body.password))) {
        throw new BadRequestException({
          code: 'wrong_password',
          message: 'Parola actuală nu este corectă.',
        });
      }
      if (newEmail === u.email.toLowerCase()) {
        throw new BadRequestException({
          code: 'email_same',
          message: 'Aceasta este deja adresa contului.',
        });
      }
      const [inUse] = await tx.execute<{ used: boolean }>(
        sql`select auth_email_in_use(${newEmail}) as used`,
      );
      if (inUse?.used) {
        throw new ConflictException({
          code: 'email_taken',
          message: 'Adresa este folosită deja de alt cont.',
        });
      }
      // O singură cerere în așteptare: cele vechi nu mai sunt valabile.
      await this.revokePending(tx, auth);
      const token = randomBytes(32).toString('base64url');
      await tx.insert(emailChanges).values({
        institutionId: auth.institutionId,
        userId: auth.userId,
        newEmail,
        tokenHash: sha256(token),
        sessionId: auth.sessionId,
        expiresAt: new Date(Date.now() + EMAIL_CHANGE_HOURS * 3_600_000),
      });
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'user.email_change_requested',
        entityType: 'user',
        entityId: auth.userId,
        metadata: { to: maskEmail(newEmail) },
        ipAddress: req.ip ?? null,
      });
      return { name: u.name, token };
    });
    await this.notifier.send(
      { institutionId: auth.institutionId, reportId: null, kind: 'email_change' },
      emailChangeConfirmMessage({
        to: newEmail,
        name: sent.name,
        url: `${this.config.staffBaseUrl}/confirma-email/${sent.token}`,
        product: this.config.productName,
      }),
    );
    return { status: 'sent', pendingEmail: newEmail };
  }

  /** „Anulează”: cererea în așteptare nu mai e valabilă. */
  @Post('account/email/cancel')
  @HttpCode(200)
  cancelEmailChange(@CurrentAuth() auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      await this.revokePending(tx, auth);
      return { status: 'cancelled' };
    });
  }

  /** Pagina din link: arată adresa nouă înainte de confirmare (un GET nu schimbă nimic). */
  @Public()
  @Get('email-change/:token')
  async viewEmailChange(@Param('token', { schema: TokenParam }) token: string) {
    const link = await this.locate(token);
    return withTenant(this.db, link.institutionId, async (tx) => {
      const [c] = await tx
        .select({ newEmail: emailChanges.newEmail, name: users.name })
        .from(emailChanges)
        .innerJoin(users, eq(users.id, emailChanges.userId))
        .where(
          and(
            eq(emailChanges.id, link.changeId),
            eq(emailChanges.institutionId, link.institutionId),
          ),
        );
      if (!c) throw new NotFoundException(INVALID_LINK);
      return c;
    });
  }

  /** Confirmarea: adresa nouă devine emailul contului; adresa veche primește un anunț. */
  @Public()
  @Post('email-change/:token')
  @HttpCode(200)
  async confirmEmailChange(
    @Param('token', { schema: TokenParam }) token: string,
    @Req() req: AuthedRequest,
  ) {
    const link = await this.locate(token);
    let result: { oldEmail: string; newEmail: string; name: string };
    try {
      result = await withTenant(this.db, link.institutionId, async (tx) => {
        // Linkul se folosește o singură dată (și la două apăsări simultane).
        const [c] = await tx
          .update(emailChanges)
          .set({ usedAt: new Date() })
          .where(
            and(
              eq(emailChanges.id, link.changeId),
              eq(emailChanges.institutionId, link.institutionId),
              isNull(emailChanges.usedAt),
            ),
          )
          .returning({ newEmail: emailChanges.newEmail, sessionId: emailChanges.sessionId });
        if (!c) throw new NotFoundException(INVALID_LINK);
        const [u] = await tx
          .select({ email: users.email, name: users.name })
          .from(users)
          .where(and(eq(users.id, link.userId), eq(users.institutionId, link.institutionId)));
        if (!u) throw new NotFoundException(INVALID_LINK);
        await tx
          .update(users)
          .set({ email: c.newEmail, updatedAt: new Date() })
          .where(and(eq(users.id, link.userId), eq(users.institutionId, link.institutionId)));
        // Celelalte sesiuni se închid; rămâne doar cea din care s-a cerut schimbarea.
        await tx
          .update(sessions)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(sessions.userId, link.userId),
              eq(sessions.institutionId, link.institutionId),
              isNull(sessions.revokedAt),
              ...(c.sessionId ? [ne(sessions.id, c.sessionId)] : []),
            ),
          );
        // Linkurile de parolă trimise pe adresa veche nu mai sunt valabile.
        await tx
          .update(userInvitations)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(userInvitations.userId, link.userId),
              eq(userInvitations.institutionId, link.institutionId),
              isNull(userInvitations.usedAt),
              isNull(userInvitations.revokedAt),
            ),
          );
        await writeAudit(tx, {
          institutionId: link.institutionId,
          actorUserId: link.userId,
          action: 'user.email_changed',
          entityType: 'user',
          entityId: link.userId,
          metadata: { from: maskEmail(u.email), to: maskEmail(c.newEmail) },
          ipAddress: req.ip ?? null,
        });
        return { oldEmail: u.email, newEmail: c.newEmail, name: u.name };
      });
    } catch (e) {
      // Adresa a fost luată de alt cont între timp.
      if (isUniqueViolation(e)) {
        throw new ConflictException({
          code: 'email_taken',
          message: 'Adresa este folosită deja de alt cont.',
        });
      }
      throw e;
    }
    await this.notifier.send(
      { institutionId: link.institutionId, reportId: null, kind: 'email_changed' },
      emailChangedMessage({
        to: result.oldEmail,
        name: result.name,
        newEmail: result.newEmail,
        product: this.config.productName,
      }),
    );
    return { status: 'changed', email: result.newEmail };
  }

  private async locate(token: string) {
    const [row] = await this.db.execute<{
      change_id: string;
      institution_id: string;
      user_id: string;
    }>(sql`select * from auth_find_email_change(${sha256(token)})`);
    if (!row) throw new NotFoundException(INVALID_LINK);
    return { changeId: row.change_id, institutionId: row.institution_id, userId: row.user_id };
  }

  /** Contul persoanei; contul de suport al platformei nu se modifică de aici. */
  private async requireOwnAccount(tx: Tx, auth: AuthContext) {
    const [u] = await tx
      .select({
        name: users.name,
        email: users.email,
        passwordHash: users.passwordHash,
        isSupport: users.isSupport,
      })
      .from(users)
      .where(and(eq(users.id, auth.userId), eq(users.institutionId, auth.institutionId)));
    if (!u || u.isSupport) {
      throw new ConflictException({
        code: 'support_account',
        message: 'Contul de suport nu se modifică.',
      });
    }
    return u;
  }

  private async revokePending(tx: Tx, auth: AuthContext) {
    await tx
      .update(emailChanges)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(emailChanges.userId, auth.userId),
          eq(emailChanges.institutionId, auth.institutionId),
          isNull(emailChanges.usedAt),
          isNull(emailChanges.revokedAt),
        ),
      );
  }
}
