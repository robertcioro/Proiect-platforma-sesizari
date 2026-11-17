import { createDb, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { apiReport, confirmLinkIn, expectAccessible, latestMail, URLS } from './fixtures';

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

test('„Distribuie”: doar pentru sesizările de pe harta publică; linkul public, fără date personale', async ({
  page,
  request,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const report = await apiReport(request, 'demo-nord', {
    description: 'Stâlp de iluminat căzut',
    address: 'Strada Secretă 7',
  });
  const tracking = `${URLS.public}/demo-nord/urmarire/${report.trackingToken}`;
  await page.goto(tracking);
  // Încă nevalidată de primărie: nu apare pe hartă, deci nu se distribuie.
  await expect(page.getByRole('heading', { name: 'Distribuie' })).toHaveCount(0);

  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db
      .update(schema.reports)
      .set({ status: 'validated', isPublic: true, title: 'Stâlp căzut pe trotuar' })
      .where(eq(schema.reports.code, report.code));
  } finally {
    await close();
  }
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Distribuie' })).toBeVisible();
  const publicUrl = `${URLS.public}/demo-nord/sustine/${report.code}`;
  await expect(page.getByRole('link', { name: 'Trimite pe WhatsApp' })).toHaveAttribute(
    'href',
    new RegExp(encodeURIComponent(publicUrl).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  );
  await page.getByRole('button', { name: 'Copiază linkul' }).click();
  await expect(page.getByText('Am copiat linkul.', { exact: false })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(publicUrl);
  await expectAccessible(page);

  // Linkul distribuit: pagina publică, cu previzualizare, fără adresa sau poza autorului.
  await page.goto(publicUrl);
  await expect(page.getByText('Stâlp căzut pe trotuar').first()).toBeVisible();
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    'content',
    /Stâlp căzut pe trotuar/,
  );
  await expect(page.getByText('Strada Secretă 7')).toHaveCount(0);
});

test('autorul își „susține” propria sesizare: „Aceasta este chiar sesizarea ta”', async ({
  page,
  request,
}) => {
  const report = await apiReport(request, 'demo-nord', { description: 'Gard prăbușit' });
  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db
      .update(schema.reports)
      .set({ status: 'validated', isPublic: true, title: 'Gard prăbușit în parc' })
      .where(eq(schema.reports.code, report.code));
  } finally {
    await close();
  }
  await page.goto(`${URLS.public}/demo-nord/sustine/${report.code}`);
  await page.getByLabel('Emailul tău').fill(report.email);
  await page.getByRole('button', { name: 'Susține sesizarea' }).click();
  await expect(page.getByRole('heading', { name: 'Verifică-ți emailul' })).toBeFocused();

  const mail = await latestMail(request, report.email, 'Confirmă susținerea');
  await page.goto(confirmLinkIn(mail.text));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Aceasta este chiar sesizarea ta',
  );
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Urmărește sesizarea' }).click();
  await expect(page.getByText('Gard prăbușit în parc').first()).toBeVisible();
});
