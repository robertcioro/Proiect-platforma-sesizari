import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { apiReport, expectAccessible, URLS } from './fixtures';

test('„Adaugă un detaliu”: text și poză nouă, vizibile apoi la „Ce ai adăugat”', async ({
  page,
  request,
}) => {
  const photo = await sharp({
    create: { width: 600, height: 400, channels: 3, background: '#7a5c3a' },
  })
    .jpeg()
    .toBuffer();
  const report = await apiReport(request, 'demo-nord', { description: 'Groapă pe strada Morii' });
  await page.goto(`${URLS.public}/demo-nord/urmarire/${report.trackingToken}`);

  await page.getByRole('button', { name: 'Adaugă un detaliu' }).click();
  await expect(page.getByRole('heading', { name: 'Adaugă un detaliu' })).toBeFocused();
  // Nimic completat: mesaj clar.
  await page.getByRole('button', { name: 'Trimite' }).click();
  await expect(page.getByText('Scrie un text sau adaugă o poză.')).toBeVisible();

  await page.getByLabel('Ce s-a schimbat (opțional)').fill('Groapa s-a mărit după ploaie.');
  await page.getByTestId('detail-photo').setInputFiles({
    name: 'groapa.jpg',
    mimeType: 'image/jpeg',
    buffer: photo,
  });
  await expect(page.getByRole('img', { name: 'Poza pe care o trimiți' })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Trimite' }).click();
  await expect(page.getByText(/Am trimis detaliul echipei/)).toBeVisible();

  await expect(page.getByRole('heading', { name: 'Ce ai adăugat' })).toBeVisible();
  await expect(page.getByText('Groapa s-a mărit după ploaie.')).toBeVisible();
  const added = page.getByRole('img', { name: 'Poză adăugată de tine' });
  await expect(added).toBeVisible();
  await expect
    .poll(() => added.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expectAccessible(page);
});
