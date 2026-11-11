import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { apiReport, E2E_PASSWORD, expectAccessible, firstLogin, testEmail, URLS } from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

test.beforeEach(async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

test('coloane: mutare cu „Anulează”, apoi mutare care rămâne; căutarea rapidă Ctrl+K', async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const title = `Bancă ruptă coloane ${Date.now()}`;
  const report = await apiReport(request, 'demo-nord', { description: title });

  const email = testEmail('operator-coloane');
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db.insert(schema.users).values({
      institutionId: NORD,
      role: 'operator',
      name: 'Operator Coloane',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }
  await firstLogin(page, email);

  // Căutarea rapidă: Ctrl+K, numărul sesizării, apoi deschiderea ei.
  await page.keyboard.press('Control+K');
  const palette = page.getByRole('dialog', { name: 'Căutare rapidă' });
  await expect(palette).toBeVisible();
  await palette.getByLabel('Caută o sesizare').fill(report.code);
  await expect(palette.getByText('O sesizare găsită')).toBeVisible();
  await expectAccessible(page);
  await palette.getByRole('link', { name: new RegExp(report.code) }).click();
  await expect(page).toHaveURL(/\?id=/);

  await page.goto(`${URLS.staff}/coloane`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizări pe coloane');
  await expectAccessible(page);
  const newCol = page.getByRole('region', { name: /^Noi/ });
  const validatedCol = page.getByRole('region', { name: /^Validate/ });
  await expect(newCol.getByRole('link', { name: title })).toBeVisible();

  // Mutare, apoi „Anulează”: cardul revine la „Noi”.
  await page.getByRole('button', { name: `Mută „${title}” în Validate` }).click();
  await expect(validatedCol.getByRole('link', { name: title })).toBeVisible();
  await page.getByRole('button', { name: 'Anulează' }).click();
  await expect(newCol.getByRole('link', { name: title })).toBeVisible();

  // Mutare lăsată să plece (5 secunde): după reîncărcare, rămâne în „Validate”.
  await page.getByRole('button', { name: `Mută „${title}” în Validate` }).click();
  await expect(page.getByText(`Sesizarea ${report.code} a fost validată.`)).toBeVisible();
  await expect(page.getByText(`Sesizarea ${report.code} a fost validată.`)).toBeHidden({
    timeout: 10_000,
  });
  await page.reload();
  await expect(validatedCol.getByRole('link', { name: title })).toBeVisible();
});
