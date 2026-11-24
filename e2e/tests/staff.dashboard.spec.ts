import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { apiReport, E2E_PASSWORD, expectAccessible, firstLogin, testEmail, URLS } from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

test('rapoarte: cifre, grafic, hartă, tabele și export CSV', async ({ page, request }) => {
  const { code } = await apiReport(request, 'demo-nord', {
    description: 'Sesizare pentru raport',
    lat: '45.7540',
    lng: '21.2270',
    address: 'Piața Victoriei',
  });

  const adminEmail = testEmail('admin-rapoarte');
  await createStaff(adminEmail, 'admin', 'Admin Rapoarte');
  await firstLogin(page, adminEmail);
  await page.getByRole('link', { name: 'Statistici' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Statistici');

  // Cifrele perioadei (implicit ultimele 30 de zile) includ sesizarea de azi.
  const received = page
    .locator('.kpi')
    .filter({ has: page.getByText('Primite', { exact: true }) })
    .locator('.kpi__value');
  await expect(received).not.toHaveText('0');
  await expect(page.getByRole('link', { name: 'Ultimele 30 de zile' })).toHaveAttribute(
    'aria-current',
    'page',
  );

  // Graficul: cifrele zilei la săgeți; tabelul are aceleași date.
  await expect(page.getByRole('heading', { name: 'Primite și rezolvate pe zile' })).toBeVisible();
  const chart = page.getByRole('img', { name: /Grafic cu două linii/ });
  await chart.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.trend__tip')).toContainText('Primite');
  await page.getByText('Vezi ca tabel').click();
  await expect(page.getByRole('table', { name: 'Primite și rezolvate pe zile' })).toBeVisible();

  // Harta zonelor: cel puțin un pătrat desenat, plus tabelul zonelor.
  await expect(page.locator('.zones__map path.leaflet-interactive').first()).toBeVisible();
  await page.getByText('Vezi primele 10 zone ca tabel').click();
  await expect(
    page.getByRole('table', { name: 'Zonele cu cele mai multe sesizări' }),
  ).toBeVisible();

  await expect(page.getByRole('table', { name: 'Pe categorii' })).toContainText('Drumuri');
  await expect(page.getByRole('table', { name: 'Pe departamente' })).toContainText(
    'Drumuri și trotuare',
  );
  // „Cum stați față de alții”: comparația anonimă (sau explicația, dacă sunt prea puține primării).
  await expect(page.getByRole('heading', { name: 'Cum stați față de alții' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Ce spun cetățenii nemulțumiți' })).toBeVisible();

  // Raportul lunar pentru primar: PDF descărcat dintr-un clic.
  const pdf = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Raport lunar (PDF)' }).click();
  expect((await pdf).suggestedFilename()).toMatch(/^raport-lunar-\d{4}-\d{2}\.pdf$/);
  await expectAccessible(page);
  await page.screenshot({ path: 'test-results/rapoarte.png', fullPage: true });

  // Export CSV: fișier pentru Excel, fără emailul cetățeanului.
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Descarcă CSV (Excel)' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^sesizari_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await (await file.createReadStream()).toArray();
  const text = Buffer.concat(csv).toString('utf8');
  expect(text.startsWith('﻿"Număr";')).toBe(true);
  expect(text).toContain(code);
  expect(text).toContain('Piața Victoriei');
  expect(text).not.toContain('@example.test');

  // Perioadă aleasă de mână; o perioadă greșită arată un mesaj și revine la implicit.
  await page.getByLabel('De la').fill('2020-01-01');
  await page.getByLabel('Până la').fill('2020-01-31');
  await page.getByRole('button', { name: 'Aplică' }).click();
  await expect(page.getByText('Perioada: 01.01.2020 – 31.01.2020')).toBeVisible();
  await expect(received).toHaveText('0');
  await expect(page.getByText('Nicio sesizare în perioada aleasă.')).toBeVisible();
  await page.goto(`${page.url().split('?')[0]}?de_la=2020-01-01&pana_la=2024-01-01`);
  await expect(page.locator('.ui-alert')).toContainText('Perioada aleasă nu e validă');
});

test('rapoartele sunt doar pentru administratori', async ({ page }) => {
  const email = testEmail('operator-rapoarte');
  await createStaff(email, 'operator', 'Operator Rapoarte');
  await firstLogin(page, email);
  // Operatorul nu vede linkul și e trimis înapoi la sesizări dacă intră direct.
  await expect(page.getByRole('link', { name: 'Statistici' })).toHaveCount(0);
  await page.goto(`${URLS.staff}/rapoarte`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizări');
});

async function createStaff(email: string, role: 'admin' | 'operator', name: string) {
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db.insert(schema.users).values({
      institutionId: NORD,
      role,
      name,
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }
}
