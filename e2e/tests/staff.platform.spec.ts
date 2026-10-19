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

test.beforeEach(async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

test('proprietarul platformei: instituție nouă cu primul admin; nu intră în panoul primăriilor', async ({
  page,
  request,
}) => {
  const email = testEmail('proprietar');
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db.insert(schema.users).values({
      institutionId: PLATFORM_INSTITUTION_ID,
      role: 'super_admin',
      name: 'Proprietar Platformă',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }
  await firstLogin(page, email, 'Instituții');
  await expect(page.getByRole('link', { name: 'Instituții' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  // Paginile primăriilor nu sunt pentru el: ajunge înapoi la /platforma.
  for (const path of ['/', '/setari', '/rapoarte']) {
    await page.goto(`${URLS.staff}${path}`);
    await expect(page).toHaveURL(`${URLS.staff}/platforma`);
  }
  await expect(page.getByRole('row', { name: /Primăria Demo Nord/ })).toBeVisible();
  await expectAccessible(page);

  // Instituție nouă: adresa se completează din nume; centrul hărții se alege mutând harta.
  const tag = Math.random().toString(36).slice(2, 6);
  const name = `Primăria Comunei Șoimuș ${tag}`;
  await page.getByRole('button', { name: 'Adaugă o instituție' }).click();
  await page.getByLabel('Numele instituției').fill(name);
  await expect(page.getByLabel('Adresa în portal')).toHaveValue(`primaria-comunei-soimus-${tag}`);
  await page.getByRole('button', { name: 'Creează instituția și trimite invitația' }).click();
  await expect(page.getByText('Mută harta pe localitatea instituției.')).toBeVisible();
  const map = page.getByRole('region', { name: /Hartă pentru alegerea centrului/ });
  await map.focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByText(/Centru ales:/)).toBeVisible();
  const adminEmail = testEmail('primul-admin');
  await page.getByLabel('Nume și prenume').fill('Maria Primul Admin');
  await page.getByLabel('Email de serviciu').fill(adminEmail);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Creează instituția și trimite invitația' }).click();
  await expect(page.getByText(`Instituția „${name}” a fost creată`)).toBeVisible();
  const row = page.getByRole('row', { name: new RegExp(name) });
  await expect(row).toBeVisible();
  await page.screenshot({ path: 'test-results/platforma.png', fullPage: true });

  const invite = await latestMail(request, adminEmail, 'Invitație');
  expect(invite.text).toContain(`${URLS.staff}/invitatie/`);

  // Portalul cetățenilor are deja pagina noii primării, cu categoriile de pornire.
  const portal = await page.context().newPage();
  await portal.goto(`${URLS.public}/primaria-comunei-soimus-${tag}`);
  await expect(portal.getByRole('heading', { level: 1 })).toContainText(name);
  await expect(portal.getByText('Câini fără stăpân')).toBeVisible();

  // Încă un admin, din rândul instituției.
  await row.getByRole('button', { name: `Invită un admin pentru ${name}` }).click();
  const second = testEmail('al-doilea-admin');
  await row.getByLabel('Nume și prenume').fill('Ion Al Doilea');
  await row.getByLabel('Email de serviciu').fill(second);
  await row.getByRole('button', { name: 'Trimite invitația' }).click();
  await expect(row.getByText('Invitație trimisă.')).toBeVisible();
  await latestMail(request, second, 'Invitație');

  // Suspendare: portalul nu mai are pagina; reactivare: revine.
  await row.getByRole('button', { name: 'Suspendă' }).click();
  await row.getByRole('button', { name: /Sigur\?/ }).click();
  await expect(row).toContainText('suspendată din');
  await expectAccessible(page);
  await portal.reload();
  await expect(portal.getByRole('heading', { level: 1 })).not.toContainText(name);
  await row.getByRole('button', { name: `Reactivează ${name}` }).click();
  await expect(row).not.toContainText('suspendată din');
  await portal.reload();
  await expect(portal.getByRole('heading', { level: 1 })).toContainText(name);
});
