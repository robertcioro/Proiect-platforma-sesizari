import AxeBuilder from '@axe-core/playwright';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { solveChallenge } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';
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
  expect(
    results.violations.map(
      (v) => `${v.id}: ${v.help} → ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
    ),
  ).toEqual([]);
}

/** Cod 2FA calculat din cheia afișată pe ecran (ca aplicația de pe telefon). */
export function totpCode(secret: string, offsetSeconds = 0): string {
  return new TOTP({ secret: Secret.fromBase32(secret), digits: 6, period: 30 }).generate({
    timestamp: Date.now() + offsetSeconds * 1000,
  });
}

/** Prima autentificare a unui utilizator demo: parolă + activare 2FA din cheia afișată. */
export async function firstLogin(
  page: Page,
  email: string,
  landingHeading = 'Sesizări',
): Promise<string> {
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
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(landingHeading);
  return secret;
}

const MAILPIT = 'http://127.0.0.1:8025';

/** O adresă de email unică pentru fiecare test (emailurile ajung în Mailpit). */
export function testEmail(tag: string): string {
  return `e2e-${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`;
}

/** Ultimul email primit de adresa dată (în Mailpit), așteptând până apare. */
/** Linkul „Confirmă” dintr-un email (sesizare nouă sau susținere). */
export function confirmLinkIn(text: string): string {
  const m = text.match(/http\S+\/confirmare\/[A-Za-z0-9_-]+/);
  if (!m) throw new Error('Linkul de confirmare nu a fost găsit în email');
  return m[0];
}

export async function latestMail(
  request: APIRequestContext,
  to: string,
  subjectIncludes = '',
): Promise<{ subject: string; text: string }> {
  let found: { subject: string; text: string } | null = null;
  await expect
    .poll(
      async () => {
        const search = await request.get(
          `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`,
        );
        const { messages } = (await search.json()) as {
          messages: Array<{ ID: string; Subject: string }>;
        };
        const m = messages.find((x) => x.Subject.includes(subjectIncludes));
        if (!m) return false;
        const full = await (await request.get(`${MAILPIT}/api/v1/message/${m.ID}`)).json();
        found = { subject: full.Subject, text: full.Text };
        return true;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  return found!;
}

export function codeIn(text: string): string {
  const m = text.match(/este: (\d{6})/);
  if (!m) throw new Error('Codul nu a fost găsit în email');
  return m[1]!;
}

/**
 * Trimite o sesizare prin API, exact ca formularul: anti-spam → cod pe email (citit din Mailpit)
 * → confirmare → sesizare.
 */
export async function apiReport(
  request: APIRequestContext,
  slug: string,
  fields: {
    description: string;
    lat?: string;
    lng?: string;
    categoryName?: string;
    address?: string;
  },
  email = testEmail('api'),
  photo?: Buffer,
): Promise<{ code: string; trackingToken: string; email: string }> {
  const inst = await (await request.get(`${URLS.api}/public/institutions/${slug}`)).json();
  const category = fields.categoryName
    ? inst.categories.find((c: { name: string }) => c.name === fields.categoryName)
    : inst.categories[0];
  const challenge = await (await request.get(`${URLS.api}/public/challenge`)).json();
  const solution = await solveChallenge({ challenge, deriveKey });
  const altcha = Buffer.from(JSON.stringify({ challenge, solution })).toString('base64');

  const start = await request.post(`${URLS.api}/public/institutions/${slug}/email-verifications`, {
    data: { email, altcha },
  });
  expect(start.status()).toBe(201);
  const { verificationId } = await start.json();
  const code = codeIn((await latestMail(request, email, 'Codul tău')).text);
  const confirm = await request.post(
    `${URLS.api}/public/institutions/${slug}/email-verifications/${verificationId}/confirm`,
    { data: { code } },
  );
  expect(confirm.status()).toBe(200);
  const { emailToken } = await confirm.json();

  const sent = await request.post(`${URLS.api}/public/institutions/${slug}/reports`, {
    multipart: {
      categoryId: category.id,
      lat: fields.lat ?? (slug === 'demo-sud' ? '46.18' : '45.7561'),
      lng: fields.lng ?? (slug === 'demo-sud' ? '21.31' : '21.2287'),
      description: fields.description,
      ...(fields.address ? { address: fields.address } : {}),
      emailToken,
      ...(photo ? { photo: { name: 'p.jpg', mimeType: 'image/jpeg', buffer: photo } } : {}),
    },
  });
  expect(sent.status()).toBe(201);
  return { ...(await sent.json()), email };
}
