import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { StaffRole } from '@sesizo/shared';
import type { AuthContext, AuthedRequest, SessionState } from './auth.types.js';

export const IS_PUBLIC = 'auth:public';
export const ALLOWED_STATES = 'auth:allowed-states';
export const ROLES = 'auth:roles';

/** Ruta nu cere autentificare. Implicit, TOATE rutele cer o sesiune activă. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Ruta acceptă și sesiuni care încă așteaptă 2FA (ex. introducerea codului). */
export const AllowSessionStates = (...states: SessionState[]) =>
  SetMetadata(ALLOWED_STATES, states);

/** Doar aceste roluri au voie. Fără @Roles: orice membru al personalului autentificat. */
export const Roles = (...roles: StaffRole[]) => SetMetadata(ROLES, roles);

export const CurrentAuth = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthContext => {
    const auth = ctx.switchToHttp().getRequest<AuthedRequest>().auth;
    if (!auth) throw new Error('CurrentAuth folosit pe o rută fără autentificare');
    return auth;
  },
);
