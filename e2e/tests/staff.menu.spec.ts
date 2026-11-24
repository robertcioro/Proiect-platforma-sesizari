import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { E2E_PASSWORD, expectAccessible, firstLogin, testEmail } from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

async function createOperator(email: string, role: 'operator' | 'admin' = 'operator') {
  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.insert(schema.users).values({
      institutionId: NORD,
      role,
      name: role === 'admin' ? 'Admin Meniu' : 'Operator Meniu',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await close();
  }
}

test('pe telefon meniul stă sub butonul „Meniu” și se închide după alegerea unei pagini', async ({
  page,
}) => {
  const email = testEmail('operator-meniu');
  await createOperator(email);
  await page.setViewportSize({ width: 390, height: 844 });
  await firstLogin(page, email);

  const button = page.getByRole('button', { name: 'Meniu' });
  const menu = page.getByRole('navigation', { name: 'Meniu principal' });
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(menu).toBeHidden();
  await expect(page.getByRole('button', { name: 'Ieși din cont' })).toBeHidden();

  await button.click();
  await expect(page.getByRole('button', { name: 'Închide meniul' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(menu).toBeVisible();
  await expectAccessible(page);

  // După alegerea unei pagini, meniul se închide singur.
  await page.getByRole('link', { name: 'Contul meu' }).click();
  await expect(page).toHaveURL(/\/cont$/);
  await expect(page.getByRole('button', { name: 'Meniu' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
});

test('pe ecran mare meniul e mereu deschis; „Pe etape” ține de „Sesizări”', async ({ page }) => {
  const email = testEmail('operator-meniu-mare');
  await createOperator(email);
  await firstLogin(page, email);

  await expect(page.getByRole('button', { name: 'Meniu' })).toBeHidden();
  const menu = page.getByRole('navigation', { name: 'Meniu principal' });
  await expect(menu.getByRole('link', { name: 'Sesizări' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('navigation', { name: 'Vedere' })).toContainText('Pe etape');

  // Din „Pe etape”, meniul arată tot „Sesizări” ca pagina curentă.
  await page
    .getByRole('navigation', { name: 'Vedere' })
    .getByRole('link', { name: 'Pe etape' })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizări pe etape');
  await expect(menu.getByRole('link', { name: 'Sesizări' })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

test('lista: scurtăturile la cerere, bifa pentru neconfirmate, lista goală spune ce urmează', async ({
  page,
}) => {
  const email = testEmail('admin-lista-clara');
  await createOperator(email, 'admin');
  await firstLogin(page, email);

  // Scurtăturile de tastatură stau sub un buton.
  const keys = page.getByText('↑ ↓ (sau j / k) trec între sesizări', { exact: false });
  await expect(keys).toBeHidden();
  await page.getByText('Scurtături de tastatură').click();
  await expect(keys).toBeVisible();

  // „Ascunde sesizările neconfirmate” e o bifă separată, cu starea spusă și pentru cititoare.
  await page.getByRole('link', { name: 'Ascunde sesizările neconfirmate (oprit)' }).click();
  await expect(page).toHaveURL(/confirmate=1/);
  await expect(
    page.getByRole('link', { name: 'Ascunde sesizările neconfirmate (pornit)' }),
  ).toBeVisible();
  await expect(page.getByText('cetățeanul nu a apăsat încă linkul')).toBeVisible();

  // Căutare fără rezultat: mesajul are și drumul înapoi.
  await page.getByRole('searchbox').fill(`nimic-${Date.now()}`);
  await page.getByRole('button', { name: 'Caută' }).click();
  await expect(page.getByText('Nicio sesizare pentru acest filtru sau căutare.')).toBeVisible();
  await page.getByRole('link', { name: 'Arată toate sesizările' }).click();
  await expect(page).toHaveURL(/127\.0\.0\.1:4002\/$/);
  await expectAccessible(page);
});

test('setări: o propoziție sub fiecare filă; „Dezactivează” e roșu doar când cere confirmarea', async ({
  page,
}) => {
  // Așteaptă și revenirea butonului (5 secunde): cu testele în paralel, durează mai mult.
  test.setTimeout(60_000);
  const email = testEmail('admin-setari-clare');
  await createOperator(email, 'admin');
  await firstLogin(page, email);
  await page.getByRole('link', { name: 'Setări' }).click();
  await expect(page.getByText('Cine lucrează în panou')).toBeVisible();
  await page.getByRole('link', { name: 'Categorii' }).click();
  await expect(page.getByText('Tipurile de probleme pe care le aleg cetățenii')).toBeVisible();
  await page.getByRole('link', { name: 'Utilizatori' }).click();

  const row = page.getByRole('row', { name: /operator@demo-nord\.example\.test/ });
  const deactivate = row.getByRole('button', { name: 'Dezactivează' });
  await expect(deactivate).toHaveClass(/ui-button--secondary/);
  await deactivate.click();
  const armed = row.getByRole('button', { name: /Sigur\?/ });
  await expect(armed).toHaveClass(/ui-button--danger/);
  await expectAccessible(page);
  // Fără al doilea clic nu se întâmplă nimic: după câteva secunde revine la normal.
  await expect(row.getByRole('button', { name: 'Dezactivează' })).toBeVisible({ timeout: 8000 });
  await expect(row).toContainText('Activ');
});

test('„Pe site-ul primăriei”: adresa, butonul de copiat, codul QR și afișul de tipărit', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const email = testEmail('admin-pe-site');
  await createOperator(email, 'admin');
  await firstLogin(page, email);
  await page.getByRole('link', { name: 'Setări' }).click();
  await page.getByRole('link', { name: 'Pe site-ul primăriei' }).click();
  await expect(page.getByText('un buton de pus pe site-ul primăriei')).toBeVisible();

  const url = 'http://127.0.0.1:4000/demo-nord/sesizare-noua';
  await expect(page.getByLabel('Adresa formularului de sesizare')).toHaveValue(url);
  const code = page.getByLabel('Codul butonului');
  await expect(code).toHaveValue(
    new RegExp(`^<a href="${url}" style="[^"<>]+">Fă o sesizare</a>$`),
  );
  await page.getByRole('button', { name: 'Copiază' }).nth(1).click();
  await expect(page.getByText('Copiat.')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await code.inputValue());
  await expect(page.getByRole('img', { name: `Cod QR care deschide ${url}` })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Descarcă codul QR (SVG)' })).toHaveAttribute(
    'download',
    'cod-qr-demo-nord.svg',
  );
  await expectAccessible(page);

  await page.getByRole('link', { name: 'Afiș de tipărit' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Vezi o problemă în localitate?',
  );
  await expect(page.getByText('127.0.0.1:4000/demo-nord/sesizare-noua')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tipărește afișul' })).toBeVisible();
  await expectAccessible(page);
});

test('operatorul nu are „Pe site-ul primăriei” și nici afișul', async ({ page }) => {
  const email = testEmail('operator-pe-site');
  await createOperator(email);
  await firstLogin(page, email);
  await expect(page.getByRole('link', { name: 'Setări' })).toHaveCount(0);
  await page.goto('http://127.0.0.1:4002/afis-qr');
  await expect(page.getByRole('heading', { name: 'Vezi o problemă în localitate?' })).toHaveCount(
    0,
  );
  await page.goto('http://127.0.0.1:4002/setari/pe-site');
  await expect(page.getByLabel('Adresa formularului de sesizare')).toHaveCount(0);
});

test('„Primii pași”: ghidul rolului, până la „Am înțeles” (ținut minte pe dispozitiv)', async ({
  page,
}) => {
  const email = testEmail('operator-ghid');
  await createOperator(email);
  await firstLogin(page, email);
  const guide = page.getByRole('region', { name: 'Primii pași' });
  await expect(guide).toContainText('apeși „Validează și alocă”');
  await expectAccessible(page);
  await guide.getByRole('button', { name: 'Am înțeles' }).click();
  await expect(guide).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizări');
  await expect(page.getByRole('region', { name: 'Primii pași' })).toHaveCount(0);
});
