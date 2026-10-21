import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/*
 * Linkul „Sesizările mele”: instituția, emailul cetățeanului și data expirării, CRIPTATE (AES-256-GCM).
 * Emailul nu apare în adresa paginii (istoric, jurnale), iar linkul nu poate fi fabricat sau modificat
 * fără cheia serverului. Nu se salvează nicăieri; expiră singur.
 */

const IV_BYTES = 12;
const TAG_BYTES = 16;
export const MY_REPORTS_LINK_HOURS = 24;

interface Payload {
  i: string; // instituția
  e: string; // emailul (deja normalizat)
  x: number; // expirarea (ms)
}

export function makeMyReportsToken(
  institutionId: string,
  email: string,
  key: Buffer,
  now = Date.now(),
): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const payload: Payload = {
    i: institutionId,
    e: email,
    x: now + MY_REPORTS_LINK_HOURS * 3_600_000,
  };
  const body = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64url');
}

/** Instituția și emailul, sau null dacă linkul e invalid, modificat ori expirat. */
export function parseMyReportsToken(
  token: string,
  key: Buffer,
  now = Date.now(),
): { institutionId: string; email: string } | null {
  if (!/^[A-Za-z0-9_-]{40,1000}$/.test(token)) return null;
  const raw = Buffer.from(token, 'base64url');
  if (raw.length <= IV_BYTES + TAG_BYTES) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES));
    decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
    const json = Buffer.concat([
      decipher.update(raw.subarray(IV_BYTES, raw.length - TAG_BYTES)),
      decipher.final(),
    ]).toString('utf8');
    const p = JSON.parse(json) as Partial<Payload>;
    if (typeof p.i !== 'string' || typeof p.e !== 'string' || typeof p.x !== 'number') return null;
    if (p.x < now) return null;
    return { institutionId: p.i, email: p.e };
  } catch {
    return null; // semnătură greșită (link modificat sau altă cheie)
  }
}

export function myReportsUrl(baseUrl: string, slug: string, token: string): string {
  return `${baseUrl}/${slug}/sesizarile-mele/${token}`;
}
