import { describe, expect, it } from 'vitest';
import { checkPassword } from '../src/auth/password-policy.js';

describe('regula pentru parole', () => {
  it('acceptă parole lungi și fraze', () => {
    expect(checkPassword('cal verde pe dealul Floreasca')).toBeNull();
    expect(checkPassword('T7#vQ9!mLp2@xZ')).toBeNull();
  });

  it('refuză parolele scurte', () => {
    expect(checkPassword('Abc!12345')).toBe('too_short');
  });

  it('refuză parolele comune, și cu cifre adăugate la final', () => {
    expect(checkPassword('password1234')).toBe('common');
    expect(checkPassword('Password2026!')).toBe('common');
    expect(checkPassword('qwertyuiop12')).toBe('common');
  });

  it('refuză parolele care conțin numele, emailul sau numele platformei', () => {
    expect(checkPassword('ion.popescu-2026!', { email: 'ion.popescu@primarie.ro' })).toBe(
      'contains_personal',
    );
    expect(checkPassword('Mariana-e-cea-mai', { name: 'Mariana Ionescu' })).toBe(
      'contains_personal',
    );
    expect(checkPassword('sesizo-parola-noua', { product: 'Sesizo' })).toBe('contains_personal');
  });

  it('refuză repetițiile și șirurile simple', () => {
    expect(checkPassword('aaaaaaaaaaaa')).toBe('too_simple');
    expect(checkPassword('abababababab')).toBe('too_simple');
    expect(checkPassword('123456789012')).toBe('too_simple');
  });
});
