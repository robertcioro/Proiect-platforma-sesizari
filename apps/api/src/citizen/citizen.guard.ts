import {
  createParamDecorator,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';
import { isTrustedOrigin, SAFE_METHODS } from '../auth/auth.guard.js';
import type { AppConfig } from '../config.js';
import { CONFIG } from '../tokens.js';
import { CitizenAuthService, type CitizenContext } from './citizen-auth.service.js';

/** Cookie-ul contului de cetățean: altul decât al personalului („sid”), deci nu se amestecă. */
export const CITIZEN_COOKIE = 'csid';

export interface CitizenRequest extends Request {
  citizen?: CitizenContext;
}

/**
 * Rutele din contul de cetățean (marcate @Public() pentru garda personalului): cer o sesiune de
 * cetățean validă. O sesiune de personal nu ajunge aici, și invers.
 */
@Injectable()
export class CitizenGuard implements CanActivate {
  constructor(
    private readonly auth: CitizenAuthService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<CitizenRequest>();
    const token: unknown = req.cookies?.[CITIZEN_COOKIE];
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      throw new UnauthorizedException({ code: 'not_authenticated', message: 'Intră în cont.' });
    }
    // Apărare CSRF, ca la personal: modificările trebuie să vină din portal.
    if (!SAFE_METHODS.has(req.method) && !isTrustedOrigin(this.config, req.get('origin'))) {
      throw new ForbiddenException({
        code: 'bad_origin',
        message: 'Cererea nu vine din aplicație.',
      });
    }
    const citizen = await this.auth.resolveSession(token);
    if (!citizen) {
      throw new UnauthorizedException({ code: 'session_expired', message: 'Sesiunea a expirat.' });
    }
    req.citizen = citizen;
    return true;
  }
}

export const CurrentCitizen = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): CitizenContext => {
    const citizen = ctx.switchToHttp().getRequest<CitizenRequest>().citizen;
    if (!citizen) throw new Error('CurrentCitizen folosit pe o rută fără CitizenGuard');
    return citizen;
  },
);
