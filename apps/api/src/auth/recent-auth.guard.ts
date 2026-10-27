import {
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { schema, withTenant, type Db } from '@sesizo/db';
import { eq } from 'drizzle-orm';
import { DB } from '../tokens.js';
import type { AuthedRequest } from './auth.types.js';
import { PasskeysService } from './passkeys.service.js';

const RECENT_AUTH = 'auth:recent';
/** Cât timp ține o confirmare a identității pentru acțiunile periculoase. */
export const RECENT_AUTH_MINUTES = 5;

/**
 * Acțiune periculoasă (ex. lansarea unei instituții, ștergerea datelor unui cetățean, modul
 * suport): cere ca identitatea să fi fost confirmată (2FA) în ultimele minute. Chiar cu o sesiune
 * furată, acțiunea nu se poate face fără codul sau cheia persoanei.
 */
export const RequireRecentAuth = () => SetMetadata(RECENT_AUTH, true);

@Injectable()
export class RecentAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(DB) private readonly db: Db,
    private readonly passkeys: PasskeysService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const needed = this.reflector.getAllAndOverride<boolean>(RECENT_AUTH, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!needed) return true;
    const auth = ctx.switchToHttp().getRequest<AuthedRequest>().auth;
    if (!auth) return true; // rutele publice nu au această cerință
    const { reauthAt, support, keys } = await withTenant(
      this.db,
      auth.institutionId,
      async (tx) => {
        const [s] = await tx
          .select({ reauthAt: schema.sessions.reauthAt, supportBy: schema.sessions.supportBy })
          .from(schema.sessions)
          .where(eq(schema.sessions.id, auth.sessionId));
        return {
          reauthAt: s?.reauthAt ?? null,
          support: Boolean(s?.supportBy),
          keys: await this.passkeys.count(tx, auth),
        };
      },
    );
    // Modul suport: intrarea a cerut deja confirmarea proprietarului platformei, iar sesiunea
    // ține cel mult 60 de minute (contul de suport nu are 2FA propriu).
    if (support) return true;
    if (reauthAt && Date.now() - reauthAt.getTime() < RECENT_AUTH_MINUTES * 60_000) return true;
    throw new ForbiddenException({
      code: 'reauth_required',
      message: 'Confirmă din nou identitatea pentru această acțiune.',
      // Proprietarul platformei cu cheie: doar cheia; ceilalți: cheia (dacă au) sau codul.
      methods:
        keys === 0 ? ['totp'] : auth.role === 'super_admin' ? ['passkey'] : ['passkey', 'totp'],
    });
  }
}
