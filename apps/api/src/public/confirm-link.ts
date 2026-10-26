import { openToken, sealToken } from './sealed-token.js';

/*
 * Linkul „Confirmă” din email, după o sesizare nouă sau după „Mă afectează și pe mine”.
 * Criptat (emailul susținătorului nu apare în adresă), valabil 72 de ore: după aceea, sesizările
 * neconfirmate sunt respinse automat, iar susținerile neconfirmate pur și simplu nu se numără.
 */

export const CONFIRM_LINK_HOURS = 72;

export type ConfirmTarget =
  | { kind: 'report'; institutionId: string; reportId: string }
  | { kind: 'support'; institutionId: string; reportId: string; email: string };

export function makeConfirmToken(target: ConfirmTarget, key: Buffer, now = Date.now()): string {
  const data =
    target.kind === 'report'
      ? { k: 'r', i: target.institutionId, r: target.reportId }
      : { k: 's', i: target.institutionId, r: target.reportId, e: target.email };
  return sealToken(data, key, CONFIRM_LINK_HOURS * 3_600_000, now);
}

export function parseConfirmToken(
  token: string,
  key: Buffer,
  now = Date.now(),
): ConfirmTarget | null {
  const p = openToken(token, key, now);
  if (!p || typeof p.i !== 'string' || typeof p.r !== 'string') return null;
  if (p.k === 'r') return { kind: 'report', institutionId: p.i, reportId: p.r };
  if (p.k === 's' && typeof p.e === 'string') {
    return { kind: 'support', institutionId: p.i, reportId: p.r, email: p.e };
  }
  return null;
}

export function confirmUrl(baseUrl: string, slug: string, token: string): string {
  return `${baseUrl}/${slug}/confirmare/${token}`;
}
