import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { apiReport, E2E_PASSWORD, expectAccessible, firstLogin, testEmail, URLS } from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

test('registru: adminul mută numerotarea înainte; cetățeanul vede numărul de înregistrare', async ({
  page,
  request,
}) => {
  const email = testEmail('admin-registru');
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db.insert(schema.users).values({
      institutionId: NORD,
      role: 'admin',
      name: 'Admin Registru',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }

  await firstLogin(page, email);
  await page.goto(`${URLS.staff}/setari/registru`);
  await expect(page.getByRole('heading', { name: 'Registrul de intrare' })).toBeVisible();
  const field = page.getByLabel('Următorul număr');
  const next = Number(await field.inputValue()) + 1000;
  await field.fill(String(next));
  await page.getByRole('button', { name: 'Salvează' }).click();
  await expect(page.getByText(`Gata. Următoarea sesizare va primi numărul ${next}.`)).toBeVisible();
  await expectAccessible(page);

  // Înapoi nu se poate (browserul oprește valoarea sub minim; API-ul răspunde la fel).
  const res = await page.request.put(`${URLS.staff}/api/admin/registry`, {
    data: { nextNumber: 1 },
    headers: { origin: URLS.staff },
  });
  expect(res.status()).toBe(409);

  const report = await apiReport(request, 'demo-nord', { description: 'Test registru' });
  await page.goto(`${URLS.public}/demo-nord/urmarire/${report.trackingToken}`);
  await expect(
    page.getByText(/^Număr de înregistrare: Nr\. \d+ \/ \d{2}\.\d{2}\.\d{4}$/),
  ).toBeVisible();
  const shown = await page.getByText(/^Număr de înregistrare:/).textContent();
  expect(Number(shown!.match(/Nr\. (\d+)/)![1])).toBeGreaterThanOrEqual(next);
});
