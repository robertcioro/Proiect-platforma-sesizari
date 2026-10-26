import { openToken, sealToken } from './sealed-token.js';

/*
 * Linkul „Sesizările mele”: instituția și emailul cetățeanului, criptate, valabil 24 de ore.
 * Emailul nu apare în adresa paginii (istoric, jurnale).
 */

export const MY_REPORTS_LINK_HOURS = 24;

export function makeMyReportsToken(
  institutionId: string,
  email: string,
  key: Buffer,
  now = Date.now(),
): string {
  return sealToken({ i: institutionId, e: email }, key, MY_REPORTS_LINK_HOURS * 3_600_000, now);
}

/** Instituția și emailul, sau null dacă linkul e invalid, modificat ori expirat. */
export function parseMyReportsToken(
  token: string,
  key: Buffer,
  now = Date.now(),
): { institutionId: string; email: string } | null {
  const p = openToken(token, key, now);
  if (!p || typeof p.i !== 'string' || typeof p.e !== 'string') return null;
  return { institutionId: p.i, email: p.e };
}

export function myReportsUrl(baseUrl: string, slug: string, token: string): string {
  return `${baseUrl}/${slug}/sesizarile-mele/${token}`;
}
