import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import {
  apiReport,
  confirmLinkIn,
  expectAccessible,
  latestMail,
  testEmail,
  URLS,
} from './fixtures';

// Plăcile hărții nu se descarcă în teste (nu încărcăm serverele OpenStreetMap din CI).
test.beforeEach(async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

async function testPhoto(): Promise<Buffer> {
  return sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#7a6a55' } })
    .jpeg()
    .withExif({ IFD0: { Make: 'TelefonTest' } })
    .toBuffer();
}

test.describe('sesizare nouă (telefon)', () => {
  test('tipul ales pe pagina primăriei vine bifat; progresul numără doar ce e obligatoriu', async ({
    page,
  }) => {
    await page.goto(`${URLS.public}/demo-nord`);
    await page.locator('a.category-link', { hasText: 'Iluminat' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizare nouă');
    await expect(page.getByRole('radio', { name: /Iluminat/ })).toBeChecked();

    // Locul, tipul și emailul sunt obligatorii; poza nu intră în socoteală.
    const progress = page.getByRole('group', { name: 'Cât ai completat' });
    await expect(progress).toContainText('1 din 3 obligatorii');
    await expect(progress).toContainText('Tip: gata');
    await expect(progress).toContainText('Email: de completat');
    await page.getByLabel('Email').fill(testEmail('tip-ales'));
    await expect(progress).toContainText('2 din 3 obligatorii');
    await expectAccessible(page);
  });

  test('un tip care nu e al primăriei nu bifează nimic', async ({ page }) => {
    await page.goto(
      `${URLS.public}/demo-nord/sesizare-noua?tip=00000000-0000-0000-0000-000000000000`,
    );
    await expect(page.locator('#categorie').getByRole('radio', { checked: true })).toHaveCount(0);
  });

  test('cu GPS și poză: trimisă direct, confirmată din email, apoi pagina de urmărire', async ({
    page,
    context,
    request,
  }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 45.7561, longitude: 21.2287 });

    await page.goto(`${URLS.public}/demo-nord`);
    await page.getByRole('link', { name: 'Fă o sesizare' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizare nouă');

    // Locația e deja permisă: formularul o folosește singur.
    await expect(page.getByText('Locul a fost ales pe hartă.')).toBeVisible();

    await page.getByTestId('photo-gallery').setInputFiles({
      name: 'IMG_0042.jpg',
      mimeType: 'image/jpeg',
      buffer: await testPhoto(),
    });
    await expect(page.getByText('Poză adăugată')).toBeVisible();
    await expect(page.getByText('Locația din poză a fost ștearsă pentru siguranță.')).toBeVisible();

    await page.getByText('Iluminat', { exact: true }).click();
    await page.getByLabel('Detalii (opțional)').fill('Bec ars în fața blocului (test automat)');
    await page.getByLabel('Adresă sau reper (opțional)').fill('Str. Test 1');
    // Numele e opțional; scrie clar că nu apare public.
    await expect(page.getByText('Îl vede doar primăria. Nu apare public.')).toBeVisible();
    await page.getByLabel('Numele și prenumele (opțional)').fill('Ion Testescu');
    const email = testEmail('formular');
    await page.getByLabel('Email').fill(email);
    await expectAccessible(page);

    await page.getByRole('button', { name: 'Trimite sesizarea' }).click();

    // Trimisă direct (fără cod): pagina cere doar clicul din email.
    await expect(page).toHaveURL(
      /\/demo-nord\/sesizare-trimisa\?nr=SZ-\d{4}-\d{6}&t=[A-Za-z0-9_-]{43}$/,
    );
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mai ai un singur pas');
    await expect(page.getByRole('heading', { name: 'Verifică-ți emailul' })).toBeVisible();
    await expect(page.getByText(/^Număr de înregistrare/)).toHaveCount(0);
    // Trimisă fără cont: îndemnul (opțional) la cont, cu ce câștigă.
    const nudge = page.locator('.account-nudge');
    await expect(nudge.getByRole('heading')).toHaveText('Ține-ți sesizările într-un singur loc');
    await expect(nudge.getByRole('link', { name: 'Fă-ți un cont' })).toHaveAttribute(
      'href',
      '/cont/inregistrare',
    );
    const number = (await page.getByText(/^SZ-\d{4}-\d{6}$/).textContent())!;
    await expectAccessible(page);
    await page.screenshot({ path: 'test-results/confirma-emailul.png' });

    // Pagina de urmărire, înainte de confirmare: explicația, fără termen legal.
    const trackingUrl = page.url().replace(/.*&t=/, `${URLS.public}/demo-nord/urmarire/`);
    await page.goto(trackingUrl);
    await expect(page.getByText(/nu e încă înregistrată/)).toBeVisible();
    await expect(page.locator('[aria-current="step"]')).toContainText(
      'Acum: așteptăm să confirmi emailul',
    );
    await expect(page.getByText(/Termenul legal de răspuns/)).toHaveCount(0);

    // Emailul „Confirmă sesizarea”: un singur clic.
    const confirmMail = await latestMail(request, email, 'Confirmă sesizarea');
    expect(confirmMail.subject).toBe(`Confirmă sesizarea ${number}`);
    await page.goto(confirmLinkIn(confirmMail.text));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizare confirmată');
    const registration = (await page
      .getByText(/^Număr de înregistrare: Nr\. \d+ \/ \d{2}\.\d{2}\.\d{4}$/)
      .textContent())!.replace('Număr de înregistrare: ', '');
    await expectAccessible(page);

    // Apoi emailul obișnuit, cu numărul de înregistrare și linkul de urmărire.
    const received = await latestMail(request, email, 'a fost primită');
    expect(received.subject).toBe(`Sesizarea ${number} a fost primită`);
    expect(received.text).toContain(`${URLS.public}/demo-nord/urmarire/`);
    expect(received.text).toContain(`Numărul de înregistrare: ${registration}.`);

    // Pagina de urmărire: pașii, primul finalizat; restul urmează.
    await page.getByRole('link', { name: 'Urmărește sesizarea' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizarea ta');
    await expect(page.getByText(`Nr. ${number}`)).toBeVisible();
    await expect(page.locator('.timeline__step--done')).toHaveCount(1);
    // Pasul următor e evidențiat, cu ce se întâmplă acum.
    const current = page.locator('[aria-current="step"]');
    await expect(current).toContainText('Validată de operator');
    await expect(current).toContainText('Acum: primăria verifică sesizarea.');
    await expect(page.getByText('Primită', { exact: false }).first()).toBeVisible();
    await expect(page.getByRole('img', { name: 'Poza trimisă' })).toBeVisible();
    await expectAccessible(page);
    await page.screenshot({ path: 'test-results/urmarire.png', fullPage: true });
  });

  test('fără locație, categorie și email: lista de erori, apoi trimitere după corectare', async ({
    page,
  }) => {
    await page.goto(`${URLS.public}/demo-sud/sesizare-noua`);
    await page.getByRole('button', { name: 'Trimite sesizarea' }).click();

    const summary = page.locator('.error-summary');
    await expect(summary).toContainText('Mai ai de completat 3 lucruri înainte să trimiți.');
    await expect(summary).toBeFocused();
    await expectAccessible(page);

    // Fără GPS: cetățeanul mută harta de la tastatură (săgeți).
    await page.getByRole('region', { name: /Hartă/ }).focus();
    await page.keyboard.press('ArrowUp');
    await expect(page.getByText('Locul a fost ales pe hartă.')).toBeVisible();

    await page.getByText('Salubritate', { exact: true }).click();
    const email = testEmail('tastatura');
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Trimite sesizarea' }).click();
    await expect(page).toHaveURL(/\/demo-sud\/sesizare-trimisa\?nr=SZ-\d{4}-\d{6}&t=/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mai ai un singur pas');
  });

  test('GPS refuzat: explicație, iar harta rămâne la îndemână', async ({ page, context }) => {
    await context.clearPermissions();
    await page.goto(`${URLS.public}/demo-nord/sesizare-noua`);
    await page.getByRole('button', { name: 'Folosește locația mea' }).click();
    await expect(page.getByText('Nu putem afla locația ta')).toBeVisible();
  });
});

test('„Am deja un cod”: linkul de urmărire vine pe email', async ({ page, request }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
  const email = testEmail('am-cod');
  const { code } = await apiReport(
    request,
    'demo-nord',
    { description: 'Pentru „Am deja un cod”' },
    email,
  );

  await page.goto(`${URLS.public}/demo-nord`);
  await page.getByRole('link', { name: 'Sesizările mele' }).click();
  await page.getByRole('link', { name: 'Primește linkul pentru o singură sesizare' }).click();
  await page.getByLabel('Numărul sesizării').fill(code);
  await page.getByLabel('Emailul folosit la trimitere').fill(email);
  await page.getByRole('button', { name: 'Trimite-mi linkul' }).click();
  await expect(page.getByText(/Dacă numărul și emailul se potrivesc/)).toBeVisible();
  await expectAccessible(page);

  const mail = await latestMail(request, email, 'Linkul pentru');
  const link = mail.text.match(/(http:\/\/\S+\/urmarire\/[A-Za-z0-9_-]{43})/)![1]!;
  await page.goto(link);
  await expect(page.getByText(`Nr. ${code}`)).toBeVisible();
});
