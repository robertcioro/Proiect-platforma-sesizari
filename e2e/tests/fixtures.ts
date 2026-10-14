import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { Secret, TOTP } from 'otpauth';

// Doar pentru baza de test, recreată la fiecare rulare.
export const E2E_PASSWORD = 'Parola-E2E-2026!';

export const URLS = {
  public: 'http://127.0.0.1:4000',
  staff: 'http://127.0.0.1:4002',
} as const;

/** Verificare de accesibilitate în browser real (inclusiv contrastul culorilor). */
export async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
}

/** Cod 2FA calculat din cheia afișată pe ecran (ca aplicația de pe telefon). */
export function totpCode(secret: string, offsetSeconds = 0): string {
  return new TOTP({ secret: Secret.fromBase32(secret), digits: 6, period: 30 }).generate({
    timestamp: Date.now() + offsetSeconds * 1000,
  });
}
