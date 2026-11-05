import {
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AppConfig } from '../config.js';
import { CONFIG } from '../tokens.js';
import type { StaffRole } from '@sesizo/shared';
import { FeaturesService, roleAllowed } from '../features/features.service.js';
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
    private readonly features: FeaturesService,
    @Inject(CONFIG) private readonly config: AppConfig,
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

    // Apărare CSRF (pe lângă cookie-ul SameSite=Strict): o modificare făcută cu sesiune trebuie
    // să vină din portal sau din panou. Cererile fără „Origin” (ex. de pe server) nu sunt afectate.
    if (!SAFE_METHODS.has(req.method) && !isTrustedOrigin(this.config, req.get('origin'))) {
      throw new ForbiddenException({
        code: 'bad_origin',
        message: 'Cererea nu vine din aplicație.',
      });
    }

    const auth = await this.auth.resolveSession(token);
    // Rol oprit de proprietarul platformei (ex. echipa din teren): sesiunea nu mai e valabilă.
    if (
      !auth ||
      (auth.role === 'field_worker' &&
        !roleAllowed(auth.role, await this.features.get(auth.institutionId)))
    ) {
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

export const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Cererea vine din portal sau din panou (antetul „Origin”); fără antet = de pe server. */
export function isTrustedOrigin(config: AppConfig, origin: string | undefined): boolean {
  if (!origin) return true;
  if (config.trustedOrigins.includes(origin)) return true;
  // În dezvoltare: aceeași mașină, scrisă ca localhost sau 127.0.0.1.
  if (config.env !== 'production') {
    try {
      const host = new URL(origin).hostname;
      return ['localhost', '127.0.0.1', '[::1]', ...config.devAllowedHosts].includes(host);
    } catch {
      return false;
    }
  }
  return false;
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
