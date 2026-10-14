import { Secret, TOTP } from 'otpauth';

// Coduri de 6 cifre, la 30 de secunde, compatibile cu Google/Microsoft Authenticator.
const PERIOD = 30;

export function newTotpSecret(): string {
  return new Secret({ size: 20 }).base32;
}

function totp(secretBase32: string, issuer: string, label: string) {
  return new TOTP({
    issuer,
    label,
    algorithm: 'SHA1',
    digits: 6,
    period: PERIOD,
    secret: Secret.fromBase32(secretBase32),
  });
}

/** Adresa care se transformă în cod QR pentru aplicația de autentificare. */
export function totpUri(secretBase32: string, issuer: string, label: string): string {
  return totp(secretBase32, issuer, label).toString();
}

/**
 * Verifică un cod, acceptând și intervalul anterior/următor (ceas ușor decalat).
 * Întoarce numărul intervalului folosit (pentru a refuza refolosirea codului) sau null.
 */
export function verifyTotp(secretBase32: string, code: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const delta = totp(secretBase32, 'x', 'x').validate({ token: code, timestamp: now, window: 1 });
  if (delta === null) return null;
  return Math.floor(now / 1000 / PERIOD) + delta;
}
