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

async function createOperator(email: string) {
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db.insert(schema.users).values({
      institutionId: NORD,
      role: 'operator',
      name: 'Operator Parole',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }
}

test('„Am uitat parola”: link pe email, parolă nouă, autentificare cu ea', async ({
  page,
  request,
}) => {
  const email = testEmail('uitat-parola');
  await createOperator(email);
  const secret = await firstLogin(page, email);
  await page.getByRole('button', { name: 'Ieși din cont' }).click();
  await expect(page).toHaveURL(`${URLS.staff}/login`);

  await page.getByRole('link', { name: 'Am uitat parola' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Am uitat parola');
  await expectAccessible(page);
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Trimite linkul' }).click();
  await expect(page.getByText(/Dacă există un cont cu acest email/)).toBeVisible();

  const mail = await latestMail(request, email, 'Parolă nouă');
  const link = mail.text.match(/(http:\/\/\S+\/parola-noua\/[A-Za-z0-9_-]{43})/)![1]!;
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Alege o parolă nouă' })).toBeVisible();
  await expectAccessible(page);
  const fresh = 'barca albastra pe lacul de la Bezid';
  await page.getByLabel('Parola nouă').fill(fresh);
  await page.getByLabel('Repetă parola').fill(fresh);
  await page.getByRole('button', { name: 'Setează parola' }).click();
  await expect(page.getByRole('heading', { name: 'Parola a fost schimbată' })).toBeVisible();
  expect((await latestMail(request, email, 'a fost schimbată')).subject).toContain(
    'a fost schimbată',
  );

  // Linkul nu se poate folosi a doua oară.
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Linkul nu mai este valabil' })).toBeVisible();

  await page.goto(`${URLS.staff}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Parola').fill(fresh);
  await page.getByRole('button', { name: 'Continuă' }).click();
  // Codul 2FA din intervalul următor (același cod nu se poate refolosi).
  await page.getByLabel(/Codul de 6 cifre/).fill(totpCode(secret, 30));
  await page.getByRole('button', { name: 'Confirmă' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizări');
});

test('„Contul meu”: schimbarea parolei', async ({ page, request }) => {
  const email = testEmail('schimba-parola');
  await createOperator(email);
  await firstLogin(page, email);
  await page.getByRole('link', { name: 'Contul meu' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Contul meu');
  await expectAccessible(page);

  await page.getByLabel('Parola actuală', { exact: true }).fill('nu e parola mea deloc');
  await page.getByLabel('Parola nouă', { exact: true }).fill('vulpea roscata sare peste gard');
  await page.getByLabel('Repetă parola nouă').fill('vulpea roscata sare peste gard');
  await page.getByRole('button', { name: 'Schimbă parola' }).click();
  await expect(page.getByText('Parola actuală nu este corectă.')).toBeVisible();

  await page.getByLabel('Parola actuală', { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Schimbă parola' }).click();
  await expect(page.getByText(/Parola a fost schimbată\./)).toBeVisible();
  await latestMail(request, email, 'a fost schimbată');
});
