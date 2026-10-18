import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { apiReport, E2E_PASSWORD, expectAccessible, firstLogin, testEmail, URLS } from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

test.beforeEach(async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

test('harta publică: apare la validare; operatorul o ascunde și o arată din nou', async ({
  page,
  request,
}) => {
  const tag = Math.random().toString(36).slice(2, 7);
  const report = await apiReport(request, 'demo-nord', { description: `Problemă ${tag}` });

  const email = testEmail('operator-harta');
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db.insert(schema.users).values({
      institutionId: NORD,
      role: 'operator',
      name: 'Operator Hartă',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }
  await firstLogin(page, email);
  await page.goto(`${URLS.staff}/?q=${report.code}`);
  await page
    .getByRole('table')
    .getByRole('link', { name: `Problemă ${tag}` })
    .click();
  const detail = page.getByRole('complementary', { name: 'Detaliile sesizării' });

  // Nouă: încă nu e pe hartă.
  await expect(detail.getByText('Apare pe harta publică după validare.')).toBeVisible();
  await detail.getByLabel('Titlu scurt (opțional)').fill(`Bancă ruptă ${tag}`);
  await detail.getByRole('button', { name: 'Validează și alocă' }).click();
  await expect(detail.getByText('Afișată pe harta publică')).toBeVisible();

  const citizen = await page.context().newPage();
  await citizen.route(/tile\.openstreetmap\.org/, (route) => route.abort());
  await citizen.goto(`${URLS.public}/demo-nord/harta`);
  await expect(citizen.locator('.map-list')).toContainText(`Bancă ruptă ${tag}`);

  await detail.getByRole('button', { name: 'Ascunde de pe harta publică' }).click();
  await expect(detail.getByText('Ascunsă de pe harta publică.')).toBeVisible();
  await expectAccessible(page);
  await citizen.reload();
  await expect(citizen.locator('main')).not.toContainText(`Bancă ruptă ${tag}`);

  await detail.getByRole('button', { name: 'Arată pe harta publică' }).click();
  await expect(detail.getByText('Afișată pe harta publică')).toBeVisible();
  await citizen.reload();
  await expect(citizen.locator('.map-list')).toContainText(`Bancă ruptă ${tag}`);
});
