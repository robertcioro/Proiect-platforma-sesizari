import { readFileSync } from 'node:fs';

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 200;

// Lista parolelor comune se încarcă o singură dată (≈10.000 de cuvinte).
const COMMON = new Set(
  readFileSync(new URL('./data/common-passwords.txt', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean),
);

export type PasswordProblem =
  'too_short' | 'too_long' | 'common' | 'contains_personal' | 'too_simple';

/**
 * Regulile pentru parolele personalului (recomandări NIST 800-63B: lungime, nu complexitate forțată):
 * - minimum 12 caractere (se acceptă și fraze, cu spații);
 * - nu e o parolă comună (nici cu câteva cifre/semne adăugate la final, ex. „password2026!”);
 * - nu conține numele sau partea dinaintea „@” din email;
 * - nu e un caracter repetat sau un șir simplu (ex. „aaaaaaaaaaaa”, „123456789012”).
 */
export function checkPassword(
  password: string,
  personal: { email?: string; name?: string; product?: string } = {},
  minLength = PASSWORD_MIN_LENGTH,
): PasswordProblem | null {
  if (password.length < minLength) return 'too_short';
  if (password.length > PASSWORD_MAX_LENGTH) return 'too_long';

  const lower = password.toLowerCase();
  const base = lower.replace(/[\d\W_]+$/u, '');
  if (COMMON.has(lower) || (base.length >= 4 && COMMON.has(base))) return 'common';

  const parts = [
    personal.email?.split('@')[0],
    ...(personal.name?.split(/\s+/) ?? []),
    personal.product,
  ]
    .map((p) => p?.toLowerCase().trim())
    .filter((p): p is string => Boolean(p && p.length >= 3));
  if (parts.some((p) => lower.includes(p))) return 'contains_personal';

  if (new Set(lower).size <= 3) return 'too_simple';
  if (isSequence(lower)) return 'too_simple';
  return null;
}

function isSequence(s: string): boolean {
  const codes = [...s].map((c) => c.charCodeAt(0));
  const step = codes[1]! - codes[0]!;
  if (Math.abs(step) !== 1) return false;
  return codes.every(
    (c, i) => i === 0 || c - codes[i - 1]! === step || (c === 48 && codes[i - 1] === 57),
  );
}
