import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { apiReport, codeIn, expectAccessible, latestMail, testEmail, URLS } from './fixtures';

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
  test('cu GPS și poză: cod pe email, confirmare, apoi pagina de urmărire', async ({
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
    const email = testEmail('formular');
    await page.getByLabel('Email').fill(email);
    await expectAccessible(page);

    await page.getByRole('button', { name: 'Trimite sesizarea' }).click();

    // Pasul cu codul: codul vine pe email (citit din Mailpit, ca din căsuța cetățeanului).
    await expect(page.getByRole('heading', { name: 'Confirmă adresa de email' })).toBeFocused();
    await expectAccessible(page);
    // Formularul (cu butonul de jos) e ascuns cât timp se cere codul.
    await expect(page.getByRole('button', { name: 'Trimite sesizarea', exact: true })).toBeHidden();
    await page.screenshot({ path: 'test-results/cod-email.png' });
    const code = codeIn((await latestMail(request, email, 'Codul tău')).text);
    await page.getByLabel('Codul de 6 cifre').fill(code);
    await page.getByRole('button', { name: 'Confirmă și trimite sesizarea' }).click();

    await expect(page).toHaveURL(
      /\/demo-nord\/sesizare-trimisa\?nr=SZ-\d{4}-\d{6}&t=[A-Za-z0-9_-]{43}$/,
    );
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Mulțumim, sesizarea a fost primită',
    );
    const number = (await page.getByText(/^SZ-\d{4}-\d{6}$/).textContent())!;
    const registration = (await page
      .getByText(/^Număr de înregistrare: Nr\. \d+ \/ \d{2}\.\d{2}\.\d{4}$/)
      .textContent())!.replace('Număr de înregistrare: ', '');
    await expectAccessible(page);

    // Emailul de confirmare a sosit, cu linkul de urmărire.
    const received = await latestMail(request, email, 'a fost primită');
    expect(received.subject).toBe(`Sesizarea ${number} a fost primită`);
    expect(received.text).toContain(`${URLS.public}/demo-nord/urmarire/`);
    expect(received.text).toContain(`Numărul de înregistrare: ${registration}.`);

    // Pagina de urmărire: pașii, primul finalizat; restul urmează.
    await page.getByRole('link', { name: 'Urmărește sesizarea' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizarea ta');
    await expect(page.getByText(`Nr. ${number}`)).toBeVisible();
    await expect(page.locator('.timeline__step--done')).toHaveCount(1);
    await expect(page.getByText('Primită', { exact: false }).first()).toBeVisible();
    await expect(page.getByRole('img', { name: 'Poza trimisă' })).toBeVisible();
    await expectAccessible(page);
    await page.screenshot({ path: 'test-results/urmarire.png', fullPage: true });
  });

  test('fără locație, categorie și email: lista de erori, apoi trimitere după corectare', async ({
    page,
    request,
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
    const code = codeIn((await latestMail(request, email, 'Codul tău')).text);
    await page.getByLabel('Codul de 6 cifre').fill(code);
    await page.getByRole('button', { name: 'Confirmă și trimite sesizarea' }).click();
    await expect(page).toHaveURL(/\/demo-sud\/sesizare-trimisa\?nr=SZ-\d{4}-\d{6}&t=/);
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
