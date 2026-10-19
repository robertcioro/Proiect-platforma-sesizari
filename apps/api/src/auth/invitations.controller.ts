import { createHash } from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import { hashPassword, schema, withTenant, type Db } from '@sesizo/db';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AppConfig } from '../config.js';
import { passwordChangedMessage } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB } from '../tokens.js';
import type { AuthedRequest } from './auth.types.js';
import { Public } from './decorators.js';
import { checkPassword, PASSWORD_MAX_LENGTH } from './password-policy.js';

const { users, userInvitations, institutions, sessions } = schema;

const TokenParam = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const SetPasswordBody = z.object({ password: z.string().min(1).max(PASSWORD_MAX_LENGTH) });

const NOT_FOUND = {
  code: 'invitation_invalid',
  message: 'Invitația nu este valabilă sau a expirat. Cere administratorului o invitație nouă.',
};

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Invitația unui funcționar nou: își alege singur parola (apoi se autentifică și activează 2FA). */
@Public()
@UseGuards(ThrottlerGuard)
@SkipThrottle({ reports: true, verify: true })
@Controller('auth/invitations')
export class InvitationsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifier: Notifier,
  ) {}

  private async locate(token: string) {
    const [row] = await this.db.execute<{
      invitation_id: string;
      institution_id: string;
      user_id: string;
      purpose: 'invite' | 'reset';
    }>(sql`select * from auth_find_invitation(${sha256(token)})`);
    if (!row) throw new NotFoundException(NOT_FOUND);
    return {
      invitationId: row.invitation_id,
      institutionId: row.institution_id,
      userId: row.user_id,
      purpose: row.purpose,
    };
  }

  @Get(':token')
  async view(@Param('token', { schema: TokenParam }) token: string) {
    const inv = await this.locate(token);
    return withTenant(this.db, inv.institutionId, async (tx) => {
      const [u] = await tx
        .select({ name: users.name, email: users.email, institution: institutions.name })
        .from(users)
        .innerJoin(institutions, eq(institutions.id, users.institutionId))
        .where(and(eq(users.id, inv.userId), eq(users.institutionId, inv.institutionId)));
      if (!u) throw new NotFoundException(NOT_FOUND);
      // „reset” = „Am uitat parola” (pagina are alt titlu); „invite” = cont nou.
      return { ...u, purpose: inv.purpose };
    });
  }

  @Post(':token')
  @HttpCode(200)
  async setPassword(
    @Param('token', { schema: TokenParam }) token: string,
    @Body({ schema: SetPasswordBody }) body: z.infer<typeof SetPasswordBody>,
    @Req() req: AuthedRequest,
  ) {
    const inv = await this.locate(token);
    const [u] = await withTenant(this.db, inv.institutionId, (tx) =>
      tx
        .select({ name: users.name, email: users.email })
        .from(users)
        .where(and(eq(users.id, inv.userId), eq(users.institutionId, inv.institutionId))),
    );
    if (!u) throw new NotFoundException(NOT_FOUND);

    const problem = checkPassword(body.password, {
      email: u.email,
      name: u.name,
      product: this.config.productName,
    });
    if (problem)
      throw new BadRequestException({
        code: `password_${problem}`,
        message: 'Parola nu respectă regulile.',
      });

    const passwordHash = await hashPassword(body.password);
    await withTenant(this.db, inv.institutionId, async (tx) => {
      // Invitația se folosește o singură dată (protecție și la două trimiteri simultane).
      const used = await tx
        .update(userInvitations)
        .set({ usedAt: new Date() })
        .where(and(eq(userInvitations.id, inv.invitationId), isNull(userInvitations.usedAt)))
        .returning({ id: userInvitations.id });
      if (used.length === 0) throw new NotFoundException(NOT_FOUND);
      await tx
        .update(userInvitations)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(userInvitations.userId, inv.userId),
            ne(userInvitations.id, inv.invitationId),
            isNull(userInvitations.usedAt),
            isNull(userInvitations.revokedAt),
          ),
        );
      await tx
        .update(users)
        .set({ passwordHash, failedLoginCount: 0, lockedUntil: null, updatedAt: new Date() })
        .where(and(eq(users.id, inv.userId), eq(users.institutionId, inv.institutionId)));
      if (inv.purpose === 'reset') {
        // Parolă nouă: toate sesiunile deschise se închid (ex. dacă cineva intrase cu parola veche).
        await tx
          .update(sessions)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(sessions.userId, inv.userId),
              eq(sessions.institutionId, inv.institutionId),
              isNull(sessions.revokedAt),
            ),
          );
      }
      await writeAudit(tx, {
        institutionId: inv.institutionId,
        actorUserId: inv.userId,
        action: inv.purpose === 'reset' ? 'user.password_reset' : 'user.password_set',
        entityType: 'user',
        entityId: inv.userId,
        ipAddress: req.ip ?? null,
      });
    });
    if (inv.purpose === 'reset') {
      await this.notifier.send(
        { institutionId: inv.institutionId, reportId: null, kind: 'password_changed' },
        passwordChangedMessage({ to: u.email, name: u.name, product: this.config.productName }),
      );
    }
    return { status: 'ok', email: u.email };
  }
}
