import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import {
  E2E_PASSWORD,
  expectAccessible,
  firstLogin,
  latestMail,
  testEmail,
  totpCode,
  URLS,
} from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

test('„Contul meu”: nume și telefon; email nou confirmat din link; intrare cu adresa nouă', async ({
  page,
  request,
}) => {
  const email = testEmail('cont');
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db.insert(schema.users).values({
      institutionId: NORD,
      role: 'operator',
      name: 'Operator Cont',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }
  const secret = await firstLogin(page, email);
  await page.getByRole('link', { name: 'Contul meu' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Contul meu');

  // 1. Numele și telefonul.
  await page.getByRole('button', { name: 'Modifică numele sau telefonul' }).click();
  await page.getByLabel('Nume', { exact: true }).fill('Maria Cont');
  await page.getByLabel(/^Telefon/).fill('telefonul meu');
  await page.getByRole('button', { name: 'Salvează' }).click();
  await expect(page.getByText(/Numărul de telefon pare greșit/)).toBeVisible();
  await page.getByLabel(/^Telefon/).fill('0712 345 678');
  await page.getByRole('button', { name: 'Salvează' }).click();
  await expect(page.getByText('Datele au fost salvate.')).toBeVisible();
  await expect(page.locator('.detail__facts')).toContainText('Maria Cont');
  await expect(page.locator('.detail__facts')).toContainText('0712 345 678');
  await expectAccessible(page);

  // 2. Emailul: cu parolă greșită nu merge; cu cea bună pleacă linkul pe adresa nouă.
  const newEmail = testEmail('cont-nou');
  await page.getByLabel('Adresa nouă').fill(newEmail);
  await page.getByLabel('Parola actuală (pentru siguranță)').fill('nu e parola mea deloc');
  await page.getByRole('button', { name: 'Trimite linkul de confirmare' }).click();
  await expect(page.getByText('Parola actuală nu este corectă.')).toBeVisible();
  await page.getByLabel('Adresa nouă').fill(newEmail);
  await page.getByLabel('Parola actuală (pentru siguranță)').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Trimite linkul de confirmare' }).click();
  await expect(page.getByText(`Ți-am trimis un link de confirmare la ${newEmail}`)).toBeVisible();
  await expect(page.getByText(`Așteaptă confirmarea: ${newEmail}`)).toBeVisible();
  // Până la confirmare, contul are adresa veche.
  await expect(page.locator('.detail__facts')).toContainText(email);

  // 3. Linkul din email: pagina arată adresa; schimbarea se face la apăsarea butonului.
  const mail = await latestMail(request, newEmail, 'Confirmă adresa nouă');
  const link = mail.text.match(/http\S+\/confirma-email\/[A-Za-z0-9_-]{43}/)![0];
  await page.goto(link.replace(/^http:\/\/[^/]+/, URLS.staff));
  await expect(page.getByRole('heading', { name: 'Confirmă adresa nouă de email' })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Confirmă adresa nouă' }).click();
  await expect(page.getByText('Gata, emailul a fost schimbat')).toBeVisible();
  await latestMail(request, email, 'a fost schimbat');

  // 4. Intrarea se face acum cu adresa nouă.
  await page.context().clearCookies();
  await page.goto(`${URLS.staff}/login`);
  await page.getByLabel('Email').fill(newEmail);
  await page.getByLabel('Parola').fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Continuă' }).click();
  await page.getByLabel(/Codul de 6 cifre/).fill(totpCode(secret, 30));
  await page.getByRole('button', { name: 'Confirmă' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizări');
});
