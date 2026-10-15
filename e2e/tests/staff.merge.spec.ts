import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import {
  apiReport,
  E2E_PASSWORD,
  expectAccessible,
  firstLogin,
  latestMail,
  testEmail,
  URLS,
} from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

test.beforeEach(async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

test('posibil duplicat: operatorul îmbină sesizările; cetățeanul ajunge la sesizarea păstrată', async ({
  page,
  request,
}) => {
  // Două sesizări de același tip, la ~30 m, într-un loc propriu acestui test.
  const spot = { lat: 45.73 + Math.random() * 0.02, lng: 21.19 + Math.random() * 0.02 };
  const main = await apiReport(request, 'demo-nord', {
    description: 'Groapă adâncă pe carosabil (prima)',
    lat: spot.lat.toFixed(6),
    lng: spot.lng.toFixed(6),
  });
  const dup = await apiReport(request, 'demo-nord', {
    description: 'Groapă pe stradă (a doua)',
    lat: (spot.lat + 0.00027).toFixed(6),
    lng: spot.lng.toFixed(6),
  });

  const email = testEmail('operator-duplicate');
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db.insert(schema.users).values({
      institutionId: NORD,
      role: 'operator',
      name: 'Operator Duplicate',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }
  // Orice eroare raportată de React/Next în consolă face testul să pice.
  const consoleErrors: string[] = [];
  page.on('console', (m) => {
    // Plăcile hărții sunt blocate intenționat în teste (vezi beforeEach).
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) {
      consoleErrors.push(m.text());
    }
  });
  await firstLogin(page, email);

  await page.goto(`${URLS.staff}/?q=${dup.code}`);
  await page.getByRole('link', { name: 'Groapă pe stradă (a doua)' }).click();
  const detail = page.getByRole('complementary', { name: 'Detaliile sesizării' });
  const box = detail.locator('.duplicates');
  await expect(box.getByRole('heading', { name: 'Posibil duplicat' })).toBeVisible();
  await expect(box).toContainText(main.code);
  await expect(box).toContainText(/la (2[5-9]|3[0-5]) m/);
  await expect(box.getByRole('link', { name: 'Groapă adâncă pe carosabil (prima)' })).toBeVisible();
  await expectAccessible(page);
  await page.screenshot({ path: 'test-results/posibil-duplicat.png', fullPage: true });

  // Confirmare la al doilea click, apoi operatorul ajunge pe sesizarea păstrată.
  await box.getByRole('button', { name: `Îmbină – păstrează ${main.code}` }).click();
  await box.getByRole('button', { name: /Sigur\?/ }).click();
  await expect(detail.getByText(`Nr. ${main.code}`)).toBeVisible();
  await expect(
    detail.getByText('Un cetățean a confirmat că problema îl afectează și pe el.'),
  ).toBeVisible();
  await expect(detail.locator('.duplicates')).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
  await expectAccessible(page);

  // Sesizarea îmbinată: închisă, cu legătura spre cea păstrată.
  await page.goto(`${URLS.staff}/?q=${dup.code}`);
  await page.getByRole('link', { name: 'Groapă pe stradă (a doua)' }).click();
  await expect(detail.locator('.detail__head .ui-status')).toHaveText('Închisă');
  await expect(detail.locator('.merged-note')).toContainText(main.code);

  // Cetățeanul duplicatului: email + pagina de urmărire cu linkul spre sesizarea păstrată.
  const mail = await latestMail(request, dup.email, 'a fost unită');
  expect(mail.subject).toBe(`Sesizarea ${dup.code} a fost unită cu ${main.code}`);
  const citizen = await page.context().newPage();
  await citizen.goto(`${URLS.public}/demo-nord/urmarire/${dup.trackingToken}`);
  await expect(
    citizen.getByRole('heading', { name: 'Aceeași problemă fusese deja semnalată' }),
  ).toBeVisible();
  await expect(citizen.getByText(`Unită cu sesizarea ${main.code}`)).toBeVisible();
  await expectAccessible(citizen);
  await citizen.getByRole('link', { name: `Urmărește sesizarea ${main.code}` }).click();
  await expect(citizen.getByRole('heading', { level: 1 })).toHaveText(
    'Sesizarea susținută de tine',
  );
  await expect(citizen.getByText(`Nr. ${main.code}`)).toBeVisible();
});
