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

const NORD = '00000000-0000-4000-8000-00000000a001';

test.beforeEach(async ({ page }) => {
  // Fără imaginile hărții de pe internet (testul verifică formularul, nu fundalul).
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

async function createStaff(
  email: string,
  role: 'operator' | 'field_worker',
  departmentId?: string,
) {
  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.insert(schema.users).values({
      institutionId: NORD,
      role,
      name: role === 'operator' ? 'Oana Ghișeu' : 'Vasile Teren',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
      ...(departmentId ? { departmentId } : {}),
    });
  } finally {
    await close();
  }
}

test('sesizare primită la telefon: operatorul o înregistrează, tipărește dovada, cetățeanul primește emailul', async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const email = testEmail('operator-ghiseu');
  await createStaff(email, 'operator');
  await firstLogin(page, email);

  await page.getByRole('link', { name: '+ Sesizare primită la telefon / ghișeu' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Sesizare primită la telefon sau la ghișeu',
  );
  await expectAccessible(page);

  const citizen = testEmail('cetatean-telefon');
  await page.getByRole('radio', { name: 'La telefon' }).check();
  await page.getByLabel('Ce fel de problemă este').selectOption({ index: 1 });
  await page.getByLabel('Ce s-a semnalat').fill('A sunat: bec ars în fața blocului 4');
  await page.getByLabel('Adresă sau reper (opțional)').fill('Str. Teilor 4');
  await page.getByLabel('Numele și prenumele').fill('Ion Telefon');
  // Un telefon greșit e oprit cu un mesaj clar.
  await page.getByLabel('Telefon', { exact: true }).fill('07-ab');
  await page.getByRole('button', { name: 'Înregistrează sesizarea' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Numărul de telefon nu pare corect.' }).first(),
  ).toBeVisible();
  await page.getByLabel('Telefon', { exact: true }).fill('0721 234 567');
  await page.getByLabel('Email', { exact: true }).fill(citizen);
  await page.getByRole('button', { name: 'Înregistrează sesizarea' }).click();

  // Dovada de înregistrare, gata de tipărit.
  await expect(page.getByRole('status')).toContainText(
    /Sesizarea SZ-\d{4}-\d{6} a fost înregistrată/,
  );
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Dovadă de înregistrare a sesizării',
  );
  const code = (await page.locator('.receipt__code').textContent())!.trim();
  await expect(page.locator('.receipt')).toContainText('La telefon');
  await expect(page.locator('.receipt')).toContainText('Str. Teilor 4');
  await expect(
    page.getByRole('img', { name: 'Cod QR spre pagina de urmărire a sesizării' }),
  ).toBeVisible();
  await expectAccessible(page);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'Tipărește dovada' })).toBeHidden();
  await page.emulateMedia({ media: 'screen' });

  // Cetățeanul primește emailul cu linkul de urmărire (fără cererea de confirmare).
  const mail = await latestMail(request, citizen, code);
  expect(mail.subject).toContain('a fost primită');

  // În panou: fișa arată calea, cine a introdus-o, numele și telefonul.
  await page.getByRole('link', { name: 'Deschide sesizarea' }).click();
  const detail = page.getByRole('complementary', { name: /Detalii/ });
  await expect(detail).toContainText('Primită la telefon, introdusă de Oana Ghișeu.');
  await expect(detail.getByRole('link', { name: '0721234567' })).toHaveAttribute(
    'href',
    'tel:0721234567',
  );
  await expect(detail).toContainText('Ion Telefon');
  await expect(page.locator('.row__meta').first()).toContainText('Primită la telefon');
});

test('echipa din teren nu are formularul', async ({ page }) => {
  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  const deps = await db.select().from(schema.departments);
  await close();
  const email = testEmail('teren-ghiseu');
  await createStaff(email, 'field_worker', deps.find((d) => d.institutionId === NORD)!.id);
  await firstLogin(page, email, 'Lucrările mele');
  await page.goto(`${URLS.staff}/sesizare-noua`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lucrările mele');
});
