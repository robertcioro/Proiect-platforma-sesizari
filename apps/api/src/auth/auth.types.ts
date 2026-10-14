import type { StaffRole } from '@sesizo/shared';
import type { Request } from 'express';

export type SessionState = 'mfa_required' | 'mfa_setup_required' | 'active';

/** Cine face cererea. Setat de AuthGuard; folosit pentru RLS (institutionId) și permisiuni. */
export interface AuthContext {
  sessionId: string;
  userId: string;
  institutionId: string;
  role: StaffRole;
  state: SessionState;
}

export interface AuthedRequest extends Request {
  auth?: AuthContext;
}

export const SESSION_COOKIE = 'sid';
