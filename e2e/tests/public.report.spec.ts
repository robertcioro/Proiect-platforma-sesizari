import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { expectAccessible, URLS } from './fixtures';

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
  test('cu GPS și poză: trimisă, confirmare cu numărul sesizării', async ({ page, context }) => {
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
    await expectAccessible(page);

    await page.getByRole('button', { name: 'Trimite sesizarea' }).click();

    await expect(page).toHaveURL(/\/demo-nord\/sesizare-trimisa\?nr=SZ-\d{4}-\d{6}$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Mulțumim, sesizarea a fost primită',
    );
    await expect(page.getByText(/^SZ-\d{4}-\d{6}$/)).toBeVisible();
    await expectAccessible(page);
  });

  test('fără locație și categorie: lista de erori, apoi trimitere după corectare', async ({
    page,
  }) => {
    await page.goto(`${URLS.public}/demo-sud/sesizare-noua`);
    await page.getByRole('button', { name: 'Trimite sesizarea' }).click();

    const summary = page.locator('.error-summary');
    await expect(summary).toContainText('Mai ai de completat 2 lucruri înainte să trimiți.');
    await expect(summary).toBeFocused();
    await expectAccessible(page);

    // Fără GPS: cetățeanul mută harta de la tastatură (săgeți).
    await page.getByRole('region', { name: /Hartă/ }).focus();
    await page.keyboard.press('ArrowUp');
    await expect(page.getByText('Locul a fost ales pe hartă.')).toBeVisible();

    await page.getByText('Salubritate', { exact: true }).click();
    await page.getByRole('button', { name: 'Trimite sesizarea' }).click();
    await expect(page).toHaveURL(/\/demo-sud\/sesizare-trimisa\?nr=SZ-\d{4}-\d{6}$/);
  });

  test('GPS refuzat: explicație, iar harta rămâne la îndemână', async ({ page, context }) => {
    await context.clearPermissions();
    await page.goto(`${URLS.public}/demo-nord/sesizare-noua`);
    await page.getByRole('button', { name: 'Folosește locația mea' }).click();
    await expect(page.getByText('Nu putem afla locația ta')).toBeVisible();
  });
});
