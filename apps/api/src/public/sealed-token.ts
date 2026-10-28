import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/*
 * Linkuri „sigilate”: un mic obiect JSON, CRIPTAT (AES-256-GCM), cu dată de expirare.
 * Conținutul (ex. emailul cetățeanului) nu apare în adresa paginii, iar linkul nu poate fi
 * fabricat sau modificat fără cheia serverului. Nu se salvează nicăieri; expiră singur.
 * Fiecare fel de link are cheia lui (un link nu poate fi folosit în locul altuia).
 */

const IV_BYTES = 12;
const TAG_BYTES = 16;
export const SEALED_TOKEN = /^[A-Za-z0-9_-]{40,1000}$/;

export function sealToken(data: object, key: Buffer, ttlMs: number, now = Date.now()): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const json = JSON.stringify({ ...data, x: now + ttlMs });
  const body = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64url');
}

/** Obiectul din link, sau null dacă linkul e invalid, modificat, expirat ori făcut cu altă cheie. */
export function openToken(
  token: string,
  key: Buffer,
  now = Date.now(),
): Record<string, unknown> | null {
  if (!SEALED_TOKEN.test(token)) return null;
  const raw = Buffer.from(token, 'base64url');
  if (raw.length <= IV_BYTES + TAG_BYTES) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
    const json = Buffer.concat([
      decipher.update(raw.subarray(IV_BYTES, raw.length - TAG_BYTES)),
      decipher.final(),
    ]).toString('utf8');
    const p = JSON.parse(json) as Record<string, unknown>;
    if (typeof p.x !== 'number' || p.x < now) return null;
    return p;
  } catch {
    return null; // semnătură greșită (link modificat sau altă cheie)
  }
}
