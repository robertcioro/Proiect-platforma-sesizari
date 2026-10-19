import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { E2E_PASSWORD, expectAccessible, firstLogin, testEmail, URLS } from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

test.beforeEach(async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

test('aspect: culoarea principală (contrast verificat), apoi revenire la implicit', async ({
  page,
}) => {
  const email = testEmail('admin-aspect');
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db.insert(schema.users).values({
      institutionId: NORD,
      role: 'admin',
      name: 'Admin Aspect',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }
  await firstLogin(page, email);
  await page.getByRole('link', { name: 'Setări' }).click();
  await page.getByRole('link', { name: 'Aspect' }).click();
  await expect(page.getByRole('heading', { name: 'Culoarea principală' })).toBeVisible();

  const hex = page.getByLabel('Codul culorii');
  const save = page.getByRole('button', { name: 'Salvează culoarea' });

  // Galben: contrast prea mic, nu se poate salva.
  await hex.fill('#ffd400');
  await expect(page.getByText(/prea mic \(minimum 4,5:1\)/)).toBeVisible();
  await expect(save).toBeDisabled();

  // Verde închis: se citește bine; previzualizarea folosește culoarea.
  await hex.fill('#0b6b5d');
  await expect(page.getByText(/se citește bine/)).toBeVisible();
  await expect(page.locator('.brand-preview .ui-button')).toHaveCSS(
    'background-color',
    'rgb(11, 107, 93)',
  );
  await expectAccessible(page);
  await save.click();
  await expect(page.getByText('Am salvat.', { exact: false })).toBeVisible();

  // Culoarea se aplică în panou și pe portalul cetățenilor.
  await expect(page.getByRole('button', { name: 'Ieși din cont' })).toBeVisible();
  const portal = await page.context().newPage();
  await portal.goto(`${URLS.public}/demo-nord`);
  await expect(portal.getByRole('link', { name: 'Fă o sesizare' })).toHaveCSS(
    'background-color',
    'rgb(11, 107, 93)',
  );
  await expectAccessible(portal);

  // Revenire la culorile implicite (confirmare la al doilea click).
  await page.getByRole('button', { name: 'Revino la culorile implicite' }).click();
  await page.getByRole('button', { name: /Sigur\?/ }).click();
  await expect(hex).toHaveValue('#1f4fd8');
  await portal.reload();
  await expect(portal.getByRole('link', { name: 'Fă o sesizare' })).toHaveCSS(
    'background-color',
    'rgb(31, 79, 216)',
  );
});

test('aspect: stema se încarcă, apare pe portal și în panou, apoi se șterge', async ({ page }) => {
  const email = testEmail('admin-stema');
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db.insert(schema.users).values({
      institutionId: NORD,
      role: 'admin',
      name: 'Admin Stemă',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }
  await firstLogin(page, email);
  await page.goto(`${URLS.staff}/setari/aspect`);
  await expect(page.getByRole('heading', { name: 'Stema sau logo-ul' })).toBeVisible();

  // SVG: refuzat (verificat pe server după conținut).
  await page.getByLabel('Încarcă stema').setInputFiles({
    name: 'stema.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40"/></svg>',
    ),
  });
  await page.getByRole('button', { name: 'Încarcă', exact: true }).click();
  await expect(page.getByText(/nu e o imagine PNG, JPEG sau WebP/)).toBeVisible();

  const png = await sharp({
    create: {
      width: 600,
      height: 600,
      channels: 4,
      background: { r: 160, g: 20, b: 40, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
  await page.getByLabel('Încarcă stema').setInputFiles({
    name: 'stema.png',
    mimeType: 'image/png',
    buffer: png,
  });
  await page.getByRole('button', { name: 'Încarcă', exact: true }).click();
  await expect(page.getByText('Am salvat stema.')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Stema Primăria Demo Nord' })).toBeVisible();
  await expect(page.locator('.sidebar__logo')).toBeVisible();
  await expectAccessible(page);

  const portal = await page.context().newPage();
  await portal.goto(`${URLS.public}/demo-nord`);
  const logo = portal.getByRole('img', { name: 'Stema Primăria Demo Nord' });
  await expect(logo).toBeVisible();
  // Imaginea chiar s-a încărcat (nu e o imagine „ruptă”).
  expect(await logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(256);
  await expectAccessible(portal);
  await portal.screenshot({ path: 'test-results/pagina-primariei-stema.png' });

  await page.getByRole('button', { name: 'Șterge stema' }).click();
  await page.getByRole('button', { name: /Sigur\?/ }).click();
  await expect(page.getByText('Nu ai încărcat încă o stemă.')).toBeVisible();
  await portal.reload();
  await expect(portal.getByRole('img', { name: 'Stema Primăria Demo Nord' })).toHaveCount(0);
});
