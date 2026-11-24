import { expect, test } from '@playwright/test';
import { apiReport, expectAccessible, latestMail, testEmail, URLS } from './fixtures';

const PASSWORD = 'o fraza lunga pentru cont';

/** Linkul din email către o pagină a contului (ex. „confirmare”, „intrare”). */
function accountLink(text: string, page: string): string {
  const m = text.match(new RegExp(`http\\S+/cont/${page}/[A-Za-z0-9_-]{43}`));
  if (!m) throw new Error(`Linkul /cont/${page}/ nu a fost găsit în email`);
  return m[0];
}

test('contul de cetățean: creare, confirmare, istoric, nivel, intrare cu parolă și cu link, ștergere', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const email = testEmail('cont');
  // O sesizare trimisă înainte de cont, cu aceeași adresă: apare în cont după confirmare.
  const old = await apiReport(request, 'demo-nord', { description: 'Trimisă fără cont' }, email);

  await page.goto(URLS.public);
  await page.getByRole('link', { name: 'Intră în cont' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Intră în cont');
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Creează un cont' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Creează un cont');
  await page.getByLabel('Numele afișat').fill('Ana Ionescu');
  await page.getByLabel('Adresa de email').fill(email);
  await page.getByLabel('Parola', { exact: true }).fill(PASSWORD);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Creează contul' }).click();
  await expect(page.getByRole('heading', { name: 'Verifică-ți emailul' })).toBeVisible();

  // Confirmarea din email: pagina se deschide, contul se activează doar la apăsarea butonului.
  const confirm = accountLink(
    (await latestMail(request, email, 'Confirmă contul')).text,
    'confirmare',
  );
  await page.goto(confirm);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Confirmă contul' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bună, Ana Ionescu!');
  await expect(page.getByRole('heading', { name: 'Spotter' })).toBeVisible();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(page.getByRole('link', { name: `Vezi sesizarea ${old.code}` })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Distribuie pe story' })).toBeVisible();
  await expectAccessible(page);

  // „Contul meu” apare sus, pe celelalte pagini.
  await page.goto(`${URLS.public}/demo-nord`);
  await expect(page.getByRole('link', { name: 'Contul meu' })).toBeVisible();

  // Din cont, formularul de sesizare nu mai cere emailul.
  await page.goto(`${URLS.public}/demo-nord/sesizare-noua`);
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue(email);
  await expect(page.getByText(/Trimiți din contul tău/)).toBeVisible();
  // Numele vine din cont (se poate schimba sau șterge).
  await expect(page.getByLabel('Numele și prenumele (opțional)')).toHaveValue('Ana Ionescu');
  // Din cont nu mai apare îndemnul „Fă-ți un cont” după trimitere.
  await page.goto(`${URLS.public}/demo-nord/sesizare-trimisa?nr=SZ-2026-000001`);
  await expect(
    page.getByRole('heading', { name: 'Ține-ți sesizările într-un singur loc' }),
  ).toHaveCount(0);

  // Ieșire, apoi intrare cu parola.
  await page.goto(`${URLS.public}/cont`);
  await page.getByRole('button', { name: 'Ieși din cont' }).click();
  await expect(page.getByRole('link', { name: 'Intră în cont' })).toBeVisible();
  await page.goto(`${URLS.public}/cont/intra`);
  await page.getByLabel('Adresa de email').first().fill(email);
  await page.getByLabel('Parola', { exact: true }).fill('parola gresita aici');
  await page.getByRole('button', { name: 'Intră', exact: true }).click();
  await expect(page.getByText(/Email sau parolă incorecte/)).toBeVisible();
  await page.getByLabel('Parola', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Intră', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bună, Ana Ionescu!');

  // Intrare fără parolă, cu link pe email (alt browser: context nou).
  const other = await page.context().browser()!.newContext();
  const second = await other.newPage();
  await second.goto(`${URLS.public}/cont/intra`);
  await second.getByLabel('Adresa de email').nth(1).fill(email);
  await second.getByRole('button', { name: 'Trimite-mi linkul' }).click();
  await expect(second.getByText(/ți-am trimis linkul de intrare/)).toBeVisible();
  const loginLink = accountLink(
    (await latestMail(request, email, 'Linkul tău de intrare')).text,
    'intrare',
  );
  await second.goto(loginLink);
  await second.getByRole('button', { name: 'Intră în cont' }).click();
  await expect(second.getByRole('heading', { level: 1 })).toHaveText('Bună, Ana Ionescu!');
  await other.close();

  // Setările: ștergerea contului cu parola.
  await page.goto(`${URLS.public}/cont/setari`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Setările contului');
  await expectAccessible(page);
  await page.getByLabel('Parola, pentru confirmare').fill(PASSWORD);
  await page.getByRole('button', { name: 'Șterge contul definitiv' }).click();
  await expect(page.getByRole('heading', { name: 'Contul a fost șters' })).toBeVisible();
  await page.goto(`${URLS.public}/cont`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Intră în cont');
});
