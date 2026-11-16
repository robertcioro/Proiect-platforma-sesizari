import { openToken, sealToken } from '../public/sealed-token.js';

/*
 * Linkurile din emailurile programărilor, criptate (ca la sesizări): nu se salvează nicăieri.
 * - „Confirmă programarea”: valabil cât e ținută ora (plus o marjă); starea din bază decide.
 * - „Mută sau anulează”: valabil până după data programării (cel mult MAX_DAYS_AHEAD în viitor).
 */

export const CONFIRM_TTL_MS = 2 * 3_600_000;
export const MANAGE_TTL_MS = 90 * 86_400_000;

export type AppointmentLinkKind = 'confirm' | 'manage';

export interface AppointmentLink {
  kind: AppointmentLinkKind;
  institutionId: string;
  appointmentId: string;
}

export function makeAppointmentToken(link: AppointmentLink, key: Buffer, now = Date.now()): string {
  return sealToken(
    { k: link.kind === 'confirm' ? 'ac' : 'am', i: link.institutionId, a: link.appointmentId },
    key,
    link.kind === 'confirm' ? CONFIRM_TTL_MS : MANAGE_TTL_MS,
    now,
  );
}

/** null = link invalid, modificat, expirat sau de alt fel decât cel cerut. */
export function parseAppointmentToken(
  token: string,
  kind: AppointmentLinkKind,
  key: Buffer,
  now = Date.now(),
): { institutionId: string; appointmentId: string } | null {
  const p = openToken(token, key, now);
  if (!p || typeof p.i !== 'string' || typeof p.a !== 'string') return null;
  if (p.k !== (kind === 'confirm' ? 'ac' : 'am')) return null;
  return { institutionId: p.i, appointmentId: p.a };
}

export const appointmentConfirmUrl = (base: string, slug: string, token: string) =>
  `${base}/${slug}/programari/confirma/${token}`;
export const appointmentManageUrl = (base: string, slug: string, token: string) =>
  `${base}/${slug}/programarea-mea/${token}`;

/*
 * Lista de așteptare: „Confirmă” (o zi) și „Nu mai vreau” (cât ține înscrierea, plus o marjă).
 */
export const WAITLIST_CONFIRM_TTL_MS = 24 * 3_600_000;
export const WAITLIST_LEAVE_TTL_MS = 35 * 86_400_000;

export type WaitlistLinkKind = 'confirm' | 'leave';

export function makeWaitlistToken(
  kind: WaitlistLinkKind,
  institutionId: string,
  entryId: string,
  key: Buffer,
  now = Date.now(),
): string {
  return sealToken(
    { k: kind === 'confirm' ? 'wc' : 'wl', i: institutionId, w: entryId },
    key,
    kind === 'confirm' ? WAITLIST_CONFIRM_TTL_MS : WAITLIST_LEAVE_TTL_MS,
    now,
  );
}

export function parseWaitlistToken(
  token: string,
  kind: WaitlistLinkKind,
  key: Buffer,
  now = Date.now(),
): { institutionId: string; entryId: string } | null {
  const p = openToken(token, key, now);
  if (!p || typeof p.i !== 'string' || typeof p.w !== 'string') return null;
  if (p.k !== (kind === 'confirm' ? 'wc' : 'wl')) return null;
  return { institutionId: p.i, entryId: p.w };
}

export const waitlistUrl = (base: string, slug: string, kind: WaitlistLinkKind, token: string) =>
  `${base}/${slug}/programari/anunta/${kind === 'confirm' ? 'confirma' : 'renunta'}/${token}`;
