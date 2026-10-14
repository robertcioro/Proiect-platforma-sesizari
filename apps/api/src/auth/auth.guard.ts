import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { StaffRole } from '@sesizo/shared';
import { AuthService } from './auth.service.js';
import { SESSION_COOKIE, type AuthedRequest, type SessionState } from './auth.types.js';
import { ALLOWED_STATES, IS_PUBLIC, ROLES } from './decorators.js';

/**
 * Rulează la FIECARE cerere (gardă globală). Implicit totul cere o sesiune activă (după 2FA);
 * excepțiile se declară explicit cu @Public() sau @AllowSessionStates(...).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const token: unknown = req.cookies?.[SESSION_COOKIE];
    if (typeof token !== 'string' || token.length === 0) {
      throw new UnauthorizedException({
        code: 'not_authenticated',
        message: 'Autentificare necesară.',
      });
    }

    const auth = await this.auth.resolveSession(token);
    if (!auth) {
      throw new UnauthorizedException({ code: 'session_expired', message: 'Sesiunea a expirat.' });
    }

    const allowed = this.reflector.getAllAndOverride<SessionState[]>(ALLOWED_STATES, targets) ?? [
      'active',
    ];
    if (!allowed.includes(auth.state)) {
      throw new UnauthorizedException({
        code: auth.state === 'active' ? 'wrong_session_state' : auth.state,
        message: 'Autentificarea în doi pași nu este finalizată.',
      });
    }

    req.auth = auth;
    return true;
  }
}

/** Verifică rolul, pe rutele marcate cu @Roles(...). Rulează după AuthGuard. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<StaffRole[]>(ROLES, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!roles || roles.length === 0) return true;
    const auth = ctx.switchToHttp().getRequest<AuthedRequest>().auth;
    if (!auth || !roles.includes(auth.role)) {
      throw new ForbiddenException({
        code: 'forbidden',
        message: 'Nu ai drepturi pentru această acțiune.',
      });
    }
    return true;
  }
}
