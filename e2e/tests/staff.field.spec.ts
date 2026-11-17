import { createDb, schema } from '@sesizo/db';
import { devices, expect, test, type Page } from '@playwright/test';
import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { apiReport, expectAccessible, firstLogin, latestMail, URLS } from './fixtures';

// Executantul folosește telefonul.
test.use({ ...devices['Pixel 7'] });

test.beforeEach(async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

const SUD_DEPARTMENT = '00000000-0000-4000-8000-00000000b101';
const SUD_INSTITUTION = '00000000-0000-4000-8000-00000000b001';

async function photo(color: string) {
  return sharp({ create: { width: 800, height: 600, channels: 3, background: color } })
    .jpeg()
    .toBuffer();
}

/** Face o poză prin butonul aplicației (care deschide camera / alegerea fișierului). */
async function takePhoto(page: Page, button: string, buffer: Buffer) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: button }).click();
  await (await chooser).setFiles({ name: 'poza.jpg', mimeType: 'image/jpeg', buffer });
}

test('echipa din teren: preiau → încep → poze → gata; cetățeanul nemulțumit redeschide sesizarea', async ({
  page,
  request,
  browser,
}) => {
  // Sesizare trimisă de cetățean și alocată echipei „Drumuri” (fără responsabil).
  const report = await apiReport(request, 'demo-sud', { description: 'Groapă adâncă pe trotuar' });
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db
      .update(schema.reports)
      .set({ status: 'assigned', departmentId: SUD_DEPARTMENT })
      .where(
        and(
          eq(schema.reports.code, report.code),
          eq(schema.reports.institutionId, SUD_INSTITUTION),
        ),
      );
  } finally {
    await db.close();
  }

  // Executantul intră și ajunge direct la „Lucrările mele”.
  await page.goto(`${URLS.staff}/login`);
  await firstLogin(page, 'teren@demo-sud.example.test', 'Lucrările mele');
  await expect(page).toHaveURL(`${URLS.staff}/teren`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lucrările mele');
  // „Mod teren”: butoane mari și contrast puternic, ținut minte pe telefon; apoi înapoi la normal.
  const fieldMode = page.getByRole('button', { name: /^Mod teren/ });
  await fieldMode.click();
  await expect(fieldMode).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-field-mode', '');
  await expectAccessible(page);
  await page.reload();
  await expect(page.getByRole('button', { name: /^Mod teren/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: /^Mod teren/ }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-field-mode', '');
  await page.getByRole('link', { name: /Ale echipei \(\d+\)/ }).click();
  await expectAccessible(page);
  await page.screenshot({ path: 'test-results/teren-lista.png' });

  // Lucrările pe hartă: din fereastra punctului, „Navighează”; apoi înapoi la listă.
  await page.getByRole('link', { name: 'Hartă', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Harta lucrărilor' })).toBeVisible();
  await page.locator('.leaflet-marker-icon.ui-pin').first().click();
  await expect(
    page.locator('.leaflet-popup').getByRole('link', { name: 'Navighează' }),
  ).toHaveAttribute('href', /google\.com\/maps\/dir/);
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Listă', exact: true }).click();

  await page.getByRole('link', { name: 'Groapă adâncă pe trotuar' }).click();
  await expect(page.getByRole('link', { name: 'Navighează' }).first()).toHaveAttribute(
    'href',
    /google\.com\/maps\/dir\/\?api=1&destination=46\.18,21\.31/,
  );

  await page.getByRole('button', { name: 'Preiau eu' }).click();
  await page.getByRole('button', { name: 'Încep lucrul' }).click();
  await expect(page.locator('.ui-status').first()).toHaveText('În lucru');

  await takePhoto(page, 'Fă poza „înainte”', await photo('#7a5c3a'));
  await expect(page.getByRole('img', { name: 'Poză înainte' })).toBeVisible();
  // „Gata” e blocat până la poza „după”.
  await expect(page.getByRole('button', { name: 'Gata – problema e rezolvată' })).toBeDisabled();
  await takePhoto(page, 'Fă poza „după”', await photo('#3a7a4a'));
  await expect(page.getByRole('img', { name: 'Poză după' })).toBeVisible();

  await page.getByLabel(/Notiță nouă/).fill('Am folosit asfalt rece, 2 saci.');
  await page.getByRole('button', { name: 'Adaugă notița' }).click();
  await expect(page.getByText('Am folosit asfalt rece, 2 saci.')).toBeVisible();
  await expectAccessible(page);
  await page.screenshot({ path: 'test-results/teren-lucrare.png', fullPage: true });

  await page.getByRole('button', { name: 'Gata – problema e rezolvată' }).click();
  await page.getByLabel('Mesaj pentru cetățean (opțional)').fill('Groapa a fost astupată.');
  await page.getByRole('button', { name: 'Confirmă: rezolvată' }).click();
  await expect(page.getByText('Lucrarea e rezolvată. Cetățeanul a fost anunțat.')).toBeVisible();

  // Cetățeanul: email „rezolvată”, pe pagina de urmărire vede poza „după” și răspunde.
  expect((await latestMail(request, report.email, 'a fost rezolvată')).text).toContain(
    'Groapa a fost astupată.',
  );
  const citizen = await (await browser.newContext({ ...devices['Pixel 7'] })).newPage();
  await citizen.goto(`${URLS.public}/demo-sud/urmarire/${report.trackingToken}`);
  await expect(citizen.getByRole('img', { name: 'Poza după rezolvare' })).toBeVisible();
  await expect(citizen.getByRole('heading', { name: 'Ești mulțumit de rezolvare?' })).toBeVisible();
  await expectAccessible(citizen);
  await citizen.getByRole('button', { name: 'Nu, problema nu e rezolvată' }).click();
  await citizen
    .getByLabel('Ce nu este în regulă? (opțional)')
    .fill('Groapa e doar acoperită cu pietriș.');
  await citizen.getByRole('button', { name: 'Trimite și redeschide sesizarea' }).click();
  await expect(citizen.getByText(/Am redeschis sesizarea/)).toBeVisible();

  // Echipa e anunțată, iar lucrarea revine „În lucru”, cu comentariul cetățeanului.
  expect((await latestMail(request, 'drumuri@demo-sud.example.test', 'redeschisă')).text).toContain(
    'doar acoperită cu pietriș',
  );
  await page.reload();
  await expect(page.locator('.ui-status').first()).toHaveText('În lucru');
  await expect(page.getByText('Groapa e doar acoperită cu pietriș.')).toBeVisible();
});
