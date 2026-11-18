import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { apiReport, E2E_PASSWORD, expectAccessible, firstLogin, testEmail, URLS } from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

test.beforeEach(async ({ page }) => {
  // Fără imaginile hărții de pe internet (testul verifică punctele, nu fundalul).
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

async function createOperator(email: string) {
  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.insert(schema.users).values({
      institutionId: NORD,
      role: 'operator',
      name: 'Operator Hartă',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await close();
  }
}

test('harta din panou: punctele cu filtrele listei; din punct se deschide sesizarea', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const tag = `HartaPanou${Date.now()}`;
  await apiReport(request, 'demo-nord', { description: `Stâlp căzut ${tag}` });
  const email = testEmail('operator-harta');
  await createOperator(email);
  await firstLogin(page, email);

  await page
    .getByRole('navigation', { name: 'Vedere' })
    .getByRole('link', { name: 'Hartă', exact: true })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizări pe hartă');
  await page.getByRole('searchbox').fill(tag);
  await page.getByRole('button', { name: 'Caută' }).click();
  await expect(page).toHaveURL(new RegExp(`q=${tag}`));
  await expect(page.getByRole('status').filter({ hasText: 'pe hartă' })).toHaveText(
    'O sesizare pe hartă.',
  );
  await expect(page.getByRole('list', { name: 'Legendă' })).toContainText('Termen depășit');
  await expectAccessible(page);

  // Punctul (se alege și de la tastatură); fereastra lui duce la sesizare.
  const pin = page.locator('.leaflet-marker-icon.ui-pin--new');
  await expect(pin).toHaveCount(1);
  await pin.click();
  await page.locator('.leaflet-popup').getByRole('link', { name: 'Deschide' }).click();
  await expect(page).toHaveURL(/\/\?id=/);
  await expect(page.getByText(`Stâlp căzut ${tag}`).first()).toBeVisible();

  // Lista alternativă (fără hartă), cu aceleași sesizări.
  await page.goto(`${URLS.staff}/harta?q=${tag}`);
  await page.getByText(/Aceleași sesizări, ca listă/).click();
  await expect(page.locator('.reports-map__list').getByRole('link')).toHaveCount(1);
  // Filtrul „Depășite”: sesizarea nouă nu are termenul depășit.
  await page.getByRole('link', { name: 'Termen depășit', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'pe hartă' })).toHaveText(
    'Nicio sesizare pe hartă.',
  );
});
