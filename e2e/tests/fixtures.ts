import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { Secret, TOTP } from 'otpauth';

// Doar pentru baza de test, recreată la fiecare rulare.
export const E2E_PASSWORD = 'Parola-E2E-2026!';

export const URLS = {
  api: 'http://127.0.0.1:4001',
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

/** Prima autentificare a unui utilizator demo: parolă + activare 2FA din cheia afișată. */
export async function firstLogin(page: Page, email: string): Promise<string> {
  await page.goto(`${URLS.staff}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Parola').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Continuă' }).click();
  await expect(
    page.getByRole('heading', { name: 'Activează autentificarea în doi pași' }),
  ).toBeVisible();
  const secret = (await page.locator('.secret').textContent())!.trim();
  await page.getByLabel(/Codul de 6 cifre/).fill(totpCode(secret));
  await page.getByRole('button', { name: 'Confirmă' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizări');
  return secret;
}
