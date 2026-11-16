import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { NORD, prepareService } from './appointments.fixtures';
import {
  E2E_PASSWORD,
  expectAccessible,
  firstLogin,
  latestMail,
  testEmail,
  URLS,
} from './fixtures';

async function createAdmin(email: string) {
  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.insert(schema.users).values({
      institutionId: NORD,
      role: 'admin',
      name: 'Admin Ghișeu',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await close();
  }
}

const tomorrow = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest' }).format(
    new Date(Date.now() + 86_400_000),
  );

test('programare făcută de funcționar: la telefon (fără email) și la ghișeu (cu email)', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const service = await prepareService({ name: `Ghișeu E2E ${Date.now()}` });
  const adminEmail = testEmail('admin-ghiseu');
  await createAdmin(adminEmail);
  await firstLogin(page, adminEmail);
  const day = tomorrow();
  await page.goto(`${URLS.staff}/programari?zi=${day}`);

  // La telefon: doar numele și telefonul.
  await page.getByRole('button', { name: '+ Programare nouă' }).click();
  await page.getByLabel('Serviciul cerut').selectOption({ label: service });
  await page.getByRole('list', { name: 'Orele libere' }).getByRole('button').first().click();
  await page.getByLabel('Numele cetățeanului').fill('Gheorghe Telefon');
  await page.getByRole('button', { name: 'Fă programarea' }).click();
  await expect(page.getByText('Scrie telefonul sau emailul cetățeanului.')).toBeVisible();
  await page.getByLabel('Telefon').fill('0256 111 222');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Fă programarea' }).click();
  await expect(page.getByText(/Programarea P-\d{4}-\d{6} a fost făcută/)).toBeVisible();
  const phoneItem = page.getByRole('listitem').filter({ hasText: 'Gheorghe Telefon' });
  await expect(phoneItem.getByText('Confirmată')).toBeVisible();
  await expect(phoneItem.getByRole('link', { name: '0256 111 222' })).toBeVisible();

  // La ghișeu, cu email: cetățeanul primește confirmarea cu linkul de mutare.
  const email = testEmail('la-ghiseu');
  await page.getByRole('button', { name: '+ Programare nouă' }).click();
  await page.getByLabel('Serviciul cerut').selectOption({ label: service });
  await page.getByRole('list', { name: 'Orele libere' }).getByRole('button').first().click();
  await page.getByLabel('Numele cetățeanului').fill('Ana Ghișeu');
  await page.getByLabel('Email (opțional)').fill(email);
  await page.getByRole('button', { name: 'Fă programarea' }).click();
  await expect(page.getByText(/Cetățeanul a primit confirmarea pe email/)).toBeVisible();
  const code = (await page.getByText(/Programarea P-/).textContent())!.match(/P-\d{4}-\d{6}/)![0];
  const mail = await latestMail(request, email, `Programarea ${code}`);
  expect(mail.text).toContain('programarea-mea');
  await expect(
    page.getByRole('listitem').filter({ hasText: 'Ana Ghișeu' }).getByText('Confirmată'),
  ).toBeVisible();
});
