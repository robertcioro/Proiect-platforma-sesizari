import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import {
  E2E_PASSWORD,
  expectAccessible,
  firstLogin,
  latestMail,
  testEmail,
  URLS,
} from './fixtures';

// Instituția internă „Platformă” (aceeași valoare ca PLATFORM_INSTITUTION_ID din @sesizo/shared).
const PLATFORM_INSTITUTION_ID = '00000000-0000-4000-8000-000000000001';

test('„Cere o demonstrație”: cererea de pe site ajunge pe email și în panoul proprietarului', async ({
  page,
  request,
}) => {
  const owner = testEmail('proprietar-cereri');
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db.insert(schema.users).values({
      institutionId: PLATFORM_INSTITUTION_ID,
      role: 'super_admin',
      name: 'Proprietar Cereri',
      email: owner,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }
  const organization = `Asociația Bloc E2E ${Date.now()}`;

  // Pe site: trimis gol întâi (greșelile apar), apoi completat corect.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${URLS.site}/#contact`);
  await page.getByRole('button', { name: 'Trimite cererea' }).click();
  await expect(page.getByText('Alegeți tipul organizației.')).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('radio', { name: 'Asociație de proprietari / administrare' }).check();
  await page.getByLabel('Numele dumneavoastră').fill('Ana Probă');
  await page.getByLabel('Numele instituției, asociației sau firmei').fill(organization);
  await page.getByLabel('Email', { exact: true }).fill('ana@example.test');
  await page.getByLabel(/Telefon/).fill('+40 712 345 678');
  await page.getByLabel(/Mesaj/).fill('Avem 3 scări.');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Trimite cererea' }).click();
  await expect(page.getByText('Mulțumim! Am primit cererea.')).toBeVisible();

  // Proprietarul primește emailul.
  const mail = await latestMail(request, owner, 'Cerere de demonstrație');
  expect(mail.subject).toBe(`Cerere de demonstrație: ${organization}`);

  // …și o vede în panou, unde o marchează rezolvată.
  await firstLogin(page, owner, 'Platforma, pe scurt');
  await page.getByRole('link', { name: 'Cereri de demonstrație' }).click();
  const card = page.locator('.demo-request').filter({ hasText: organization });
  await expect(card).toContainText('Asociație de proprietari / administrare');
  await expect(card).toContainText('ana@example.test');
  await expect(card).toContainText('Avem 3 scări.');
  await expectAccessible(page);
  await card.getByRole('button', { name: /Am contactat-o/ }).click();
  // Trece la „rezolvate” (secțiunea pliată de jos), fără buton.
  await expect(page.getByRole('heading', { name: 'De rezolvat', exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: /Am contactat-o/ })).toHaveCount(0);
  await page.getByText(/cerer(e|i) rezolvat/).click();
  await expect(card).toBeVisible();
  await expect(card).toContainText('Rezolvată pe');
});
