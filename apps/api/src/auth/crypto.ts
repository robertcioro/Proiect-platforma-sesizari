import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/** Token de sesiune aleator (256 biți), trimis doar în cookie. */
export function newSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

/** În baza de date ajunge doar hash-ul token-ului: o scurgere a bazei nu dă acces la sesiuni. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// AES-256-GCM pentru secretele 2FA. Format: v1.<iv>.<tag>.<text criptat> (base64url).
export function encryptSecret(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv, tag, data]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.');
}

export function decryptSecret(encoded: string, key: Buffer): string {
  const [version, iv, tag, data] = encoded.split('.');
  if (version !== 'v1' || !iv || !tag || !data) throw new Error('Secret criptat invalid');
  // Lungimea sigiliului e impusă: un sigiliu scurtat (mai ușor de ghicit) e refuzat.
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), {
    authTagLength: 16,
  });
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
