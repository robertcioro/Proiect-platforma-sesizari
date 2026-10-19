import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  HttpCode,
  Inject,
  Logger,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import { hashPassword, schema, verifyPassword, withTenant, type Db } from '@sesizo/db';
import { and, count, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { newInvitation } from '../admin/invitations.js';
import { writeAudit } from '../audit.js';
import type { AppConfig } from '../config.js';
import { passwordChangedMessage, passwordResetMessage } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB } from '../tokens.js';
import type { AuthContext, AuthedRequest } from './auth.types.js';
import { CurrentAuth, Public } from './decorators.js';
import { checkPassword, PASSWORD_MAX_LENGTH } from './password-policy.js';

const { users, sessions, userInvitations } = schema;

/** Cel mult atâtea linkuri „Am uitat parola” pe oră, pentru un cont. */
const RESETS_PER_HOUR = 3;

const ResetBody = z.object({ email: z.email().max(254) });
const ChangeBody = z.object({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  newPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

@UseGuards(ThrottlerGuard)
@SkipThrottle({ reports: true, verify: true })
@Controller('auth')
export class PasswordController {
  private readonly logger = new Logger('Password');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifier: Notifier,
  ) {}

  /**
   * „Am uitat parola”: răspunsul e mereu același (nu dezvăluim dacă emailul are cont).
   * Linkul pleacă pe email în fundal, ca timpul de răspuns să nu dezvăluie nimic.
   */
  @Public()
  @Post('password-reset')
  @HttpCode(202)
  requestReset(
    @Body({ schema: ResetBody }) body: z.infer<typeof ResetBody>,
    @Req() req: AuthedRequest,
  ) {
    const email = body.email.trim().toLowerCase();
    const ip = req.ip ?? null;
    void this.sendReset(email, ip).catch((e: Error) =>
      this.logger.error(`Resetare parolă: ${e.message}`),
    );
    return { status: 'accepted' };
  }

  private async sendReset(email: string, ip: string | null) {
    const [candidate] = await this.db.execute<{ user_id: string; institution_id: string }>(
      sql`select user_id, institution_id from auth_find_login_candidate(${email})`,
    );
    if (!candidate) return;
    const result = await withTenant(this.db, candidate.institution_id, async (tx) => {
      const [u] = await tx
        .select({
          name: users.name,
          email: users.email,
          isActive: users.isActive,
          isSupport: users.isSupport,
        })
        .from(users)
        .where(
          and(eq(users.id, candidate.user_id), eq(users.institutionId, candidate.institution_id)),
        );
      if (!u || !u.isActive || u.isSupport) return null;
      const [recent] = await tx
        .select({ n: count() })
        .from(userInvitations)
        .where(
          and(
            eq(userInvitations.userId, candidate.user_id),
            eq(userInvitations.purpose, 'reset'),
            gt(userInvitations.createdAt, sql`now() - interval '1 hour'`),
          ),
        );
      if ((recent?.n ?? 0) >= RESETS_PER_HOUR) return null;
      const token = await newInvitation(tx, {
        institutionId: candidate.institution_id,
        userId: candidate.user_id,
        createdBy: null,
        purpose: 'reset',
      });
      await writeAudit(tx, {
        institutionId: candidate.institution_id,
        actorUserId: candidate.user_id,
        action: 'user.password_reset_requested',
        entityType: 'user',
        entityId: candidate.user_id,
        ipAddress: ip,
      });
      return { ...u, token };
    });
    if (!result) return;
    await this.notifier.send(
      { institutionId: candidate.institution_id, reportId: null, kind: 'password_reset' },
      passwordResetMessage({
        to: result.email,
        name: result.name,
        url: `${this.config.staffBaseUrl}/parola-noua/${result.token}`,
        product: this.config.productName,
      }),
    );
  }

  /** „Schimbă parola” (din cont): parola actuală + cea nouă; celelalte sesiuni se închid. */
  @Post('password')
  @HttpCode(200)
  async change(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: ChangeBody }) body: z.infer<typeof ChangeBody>,
    @Req() req: AuthedRequest,
  ) {
    const [u] = await withTenant(this.db, auth.institutionId, (tx) =>
      tx
        .select({
          name: users.name,
          email: users.email,
          passwordHash: users.passwordHash,
          isSupport: users.isSupport,
        })
        .from(users)
        .where(and(eq(users.id, auth.userId), eq(users.institutionId, auth.institutionId))),
    );
    if (!u || u.isSupport || !u.passwordHash) {
      throw new ConflictException({
        code: 'support_account',
        message: 'Acest cont nu are parolă.',
      });
    }
    if (!(await verifyPassword(u.passwordHash, body.currentPassword))) {
      throw new BadRequestException({
        code: 'wrong_password',
        message: 'Parola actuală nu este corectă.',
      });
    }
    if (await verifyPassword(u.passwordHash, body.newPassword)) {
      throw new BadRequestException({
        code: 'password_same',
        message: 'Parola nouă trebuie să fie diferită de cea actuală.',
      });
    }
    const problem = checkPassword(body.newPassword, {
      email: u.email,
      name: u.name,
      product: this.config.productName,
    });
    if (problem) {
      throw new BadRequestException({
        code: `password_${problem}`,
        message: 'Parola nu respectă regulile.',
      });
    }
    const passwordHash = await hashPassword(body.newPassword);
    await withTenant(this.db, auth.institutionId, async (tx) => {
      await tx
        .update(users)
        .set({ passwordHash, updatedAt: new Date() })
        .where(and(eq(users.id, auth.userId), eq(users.institutionId, auth.institutionId)));
      // Celelalte sesiuni (alte dispozitive) se închid; cea curentă rămâne.
      await tx
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(sessions.userId, auth.userId),
            eq(sessions.institutionId, auth.institutionId),
            ne(sessions.id, auth.sessionId),
            isNull(sessions.revokedAt),
          ),
        );
      // Linkurile de resetare încă nefolosite nu mai sunt valabile.
      await tx
        .update(userInvitations)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(userInvitations.userId, auth.userId),
            isNull(userInvitations.usedAt),
            isNull(userInvitations.revokedAt),
          ),
        );
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'user.password_changed',
        entityType: 'user',
        entityId: auth.userId,
        ipAddress: req.ip ?? null,
      });
    });
    await this.notifier.send(
      { institutionId: auth.institutionId, reportId: null, kind: 'password_changed' },
      passwordChangedMessage({ to: u.email, name: u.name, product: this.config.productName }),
    );
    return { status: 'changed' };
  }
}
