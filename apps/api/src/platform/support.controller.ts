import {
  Body,
  ConflictException,
  Controller,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { schema, switchTenant, withTenant, type Db, type Tx } from '@sesizo/db';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { and, eq, isNull } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { SecurityAlerts } from '../auth/security-alerts.service.js';
import { SESSION_COOKIE } from '../auth/auth.types.js';
import { hashToken, newSessionToken } from '../auth/crypto.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import type { AppConfig } from '../config.js';
import { CONFIG, DB } from '../tokens.js';
import { RequireRecentAuth } from '../auth/recent-auth.guard.js';

const { users, sessions, institutions } = schema;

/** Cât durează o intrare în modul suport (apoi trebuie reluată, cu motiv). */
export const SUPPORT_MINUTES = 60;
/** Sesiunea de proprietar, păstrată cât timp e în modul suport (pentru întoarcere). */
export const PLATFORM_RETURN_COOKIE = 'psid';

const SupportBody = z.object({ reason: z.string().trim().min(10).max(500) });

/**
 * Modul suport: proprietarul platformei intră în panoul unei instituții ca administrator,
 * cu motiv scris, cel mult 60 de minute. Totul apare în jurnalul instituției.
 */
@Controller()
export class SupportController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly alerts: SecurityAlerts,
  ) {}

  private cookieOptions(expires?: Date) {
    return {
      httpOnly: true,
      secure: this.config.cookieSecure,
      sameSite: 'strict' as const,
      path: '/',
      ...(expires ? { expires } : {}),
    };
  }

  @Roles('super_admin')
  @SkipThrottle()
  @RequireRecentAuth()
  @Post('platform/institutions/:id/support')
  @HttpCode(200)
  async start(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: SupportBody }) body: z.infer<typeof SupportBody>,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (auth.institutionId !== PLATFORM_INSTITUTION_ID || id === PLATFORM_INSTITUTION_ID) {
      throw new NotFoundException();
    }
    const platformToken = (req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE];
    const token = newSessionToken();
    const expiresAt = new Date(Date.now() + SUPPORT_MINUTES * 60_000);

    const institution = await withTenant(this.db, PLATFORM_INSTITUTION_ID, async (tx) => {
      const [me] = await tx
        .select({ name: users.name, email: users.email })
        .from(users)
        .where(and(eq(users.id, auth.userId), eq(users.institutionId, PLATFORM_INSTITUTION_ID)));

      await switchTenant(tx, id);
      const [inst] = await tx
        .select({ name: institutions.name, suspendedAt: institutions.suspendedAt })
        .from(institutions)
        .where(eq(institutions.id, id));
      if (!inst) throw new NotFoundException({ code: 'not_found', message: 'Nu există.' });
      if (inst.suspendedAt) {
        throw new ConflictException({
          code: 'suspended',
          message: 'Instituția este suspendată. Reactiveaz-o înainte de a intra ca suport.',
        });
      }
      const supportUserId = await this.supportUser(tx, id);
      await tx.insert(sessions).values({
        tokenHash: hashToken(token),
        userId: supportUserId,
        institutionId: id,
        state: 'active',
        expiresAt,
        ipAddress: req.ip ?? null,
        userAgent: req.get('user-agent')?.slice(0, 500) ?? null,
        supportBy: auth.userId,
        supportReason: body.reason,
      });
      // În jurnalul instituției: cine, de ce, până când (adminii ei văd).
      await writeAudit(tx, {
        institutionId: id,
        actorUserId: supportUserId,
        action: 'support.started',
        entityType: 'institution',
        entityId: id,
        metadata: {
          by: me ? `${me.name} <${me.email}>` : null,
          reason: body.reason,
          until: expiresAt.toISOString(),
        },
        ipAddress: req.ip ?? null,
      });
      await switchTenant(tx, PLATFORM_INSTITUTION_ID);
      await writeAudit(tx, {
        institutionId: PLATFORM_INSTITUTION_ID,
        actorUserId: auth.userId,
        action: 'platform.support_started',
        entityType: 'institution',
        entityId: id,
        metadata: { reason: body.reason },
        ipAddress: req.ip ?? null,
      });
      return { name: inst.name, by: me?.name ?? 'Echipa platformei' };
    });
    await this.alerts.supportStarted(id, institution.by, body.reason, SUPPORT_MINUTES);

    // Sesiunea de proprietar se păstrează deoparte; panoul folosește sesiunea de suport.
    if (platformToken) {
      res.cookie(
        PLATFORM_RETURN_COOKIE,
        platformToken,
        this.cookieOptions(new Date(Date.now() + this.config.sessionHours * 3_600_000)),
      );
    }
    res.cookie(SESSION_COOKIE, token, this.cookieOptions(expiresAt));
    return { institution: institution.name, until: expiresAt };
  }

  /** „Ieși din modul suport”: sesiunea de suport se închide; revine sesiunea de proprietar. */
  @SkipThrottle()
  @Post('support/exit')
  @HttpCode(200)
  async exit(
    @CurrentAuth() auth: AuthContext,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    await withTenant(this.db, auth.institutionId, async (tx) => {
      const [s] = await tx
        .select({ supportBy: sessions.supportBy })
        .from(sessions)
        .where(
          and(eq(sessions.id, auth.sessionId), eq(sessions.institutionId, auth.institutionId)),
        );
      if (!s?.supportBy) {
        throw new ConflictException({ code: 'not_support', message: 'Nu ești în modul suport.' });
      }
      await tx
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.id, auth.sessionId), isNull(sessions.revokedAt)));
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'support.ended',
        entityType: 'institution',
        entityId: auth.institutionId,
        ipAddress: req.ip ?? null,
      });
    });
    const back = (req.cookies as Record<string, string> | undefined)?.[PLATFORM_RETURN_COOKIE];
    res.clearCookie(PLATFORM_RETURN_COOKIE, this.cookieOptions());
    if (back) {
      res.cookie(
        SESSION_COOKIE,
        back,
        this.cookieOptions(new Date(Date.now() + this.config.sessionHours * 3_600_000)),
      );
    } else {
      res.clearCookie(SESSION_COOKIE, this.cookieOptions());
    }
    return { status: 'ended' };
  }

  /** Contul de suport al instituției (creat la prima folosire): admin fără parolă. */
  private async supportUser(tx: Tx, institutionId: string): Promise<string> {
    const [existing] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.institutionId, institutionId), eq(users.isSupport, true)));
    if (existing) return existing.id;
    const [created] = await tx
      .insert(users)
      .values({
        institutionId,
        role: 'admin',
        isSupport: true,
        name: 'Suport platformă',
        // Adresă care nu poate primi emailuri (.invalid); contul nu are parolă.
        email: `suport-${institutionId}@platforma.invalid`,
      })
      .returning({ id: users.id });
    return created!.id;
  }
}
