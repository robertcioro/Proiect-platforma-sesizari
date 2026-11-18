import { createDb, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { and, eq } from 'drizzle-orm';
import {
  apiReport,
  confirmLinkIn,
  expectAccessible,
  latestMail,
  testEmail,
  URLS,
} from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

// Plăcile hărții nu se descarcă în teste (nu încărcăm serverele OpenStreetMap din CI).
test.beforeEach(async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

/** Simulează lucrul operatorului direct în bază: titlu, status, publicare. */
async function publish(code: string, title: string, status: 'validated' | 'resolved') {
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    const [r] = await db.db
      .update(schema.reports)
      .set({ title, status, isPublic: true })
      .where(and(eq(schema.reports.institutionId, NORD), eq(schema.reports.code, code)))
      .returning({ id: schema.reports.id });
    if (status === 'resolved') {
      await db.db.insert(schema.reportStatusHistory).values({
        institutionId: NORD,
        reportId: r!.id,
        fromStatus: 'in_progress',
        toStatus: 'resolved',
      });
    }
  } finally {
    await db.close();
  }
}

test('harta publică: doar sesizări validate, filtre, listă, „Mă afectează și pe mine”', async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    // Plăcile hărții sunt blocate intenționat (vezi beforeEach).
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) {
      errors.push(m.text());
    }
  });

  const tag = Math.random().toString(36).slice(2, 7);
  const open = await apiReport(request, 'demo-nord', {
    description: 'Text privat al autorului: Ana Pop',
    address: 'Lângă blocul autorului',
    lat: '45.7581',
    lng: '21.2299',
  });
  const done = await apiReport(request, 'demo-nord', {
    description: 'Alt text privat',
    lat: '45.7522',
    lng: '21.2201',
  });
  const hidden = await apiReport(request, 'demo-nord', { description: 'Încă nevalidată' });
  await publish(open.code, `Groapă de test ${tag}`, 'validated');
  await publish(done.code, `Bec reparat ${tag}`, 'resolved');

  // Pagina primăriei: cifrele lunii și „Rezolvate recent”.
  await page.goto(`${URLS.public}/demo-nord`);
  await expect(page.getByRole('heading', { name: 'Ultimele 30 de zile' })).toBeVisible();
  await expect(page.getByText('Sesizări primite')).toBeVisible();
  const recent = page.locator('section', {
    has: page.getByRole('heading', { name: 'Rezolvate recent' }),
  });
  await expect(recent).toContainText(`Bec reparat ${tag}`);
  await expect(recent).toContainText('în aceeași zi');
  await expectAccessible(page);
  await page.screenshot({ path: 'test-results/pagina-primariei.png', fullPage: true });
  await page.getByRole('link', { name: 'Harta', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harta sesizărilor');

  const list = page.locator('.map-list');
  await expect(list).toContainText(`Groapă de test ${tag}`);
  await expect(list).toContainText(`Bec reparat ${tag}`);
  await expect(list).not.toContainText(hidden.code);
  await expect(page.locator('main')).not.toContainText('Ana Pop');
  await expect(page.locator('main')).not.toContainText('blocul autorului');

  // Punctele de pe hartă au nume (pentru tastatură și cititoare de ecran); fereastra arată linkul.
  const pin = page.getByRole('button', { name: `Groapă de test ${tag}, În lucru` });
  await expect(pin).toBeVisible();
  await pin.click();
  await expect(page.locator('.leaflet-popup')).toContainText('Mă afectează și pe mine');
  await expectAccessible(page);
  await page.screenshot({ path: 'test-results/harta-publica.png', fullPage: true });

  // Filtru: doar rezolvate (formular GET).
  await page.getByLabel('Stare').selectOption({ label: 'Rezolvată' });
  await page.getByRole('button', { name: 'Aplică' }).click();
  await expect(page).toHaveURL(/stare=resolved/);
  await expect(list).toContainText(`Bec reparat ${tag}`);
  await expect(list).not.toContainText(`Groapă de test ${tag}`);
  // O sesizare rezolvată nu mai poate fi susținută.
  await expect(
    list.getByRole('link', { name: `Mă afectează și pe mine: Bec reparat ${tag}` }),
  ).toHaveCount(0);

  // Înapoi la toate, apoi „Mă afectează și pe mine” → email → linkul din email → pagina susținătorului.
  await page.getByLabel('Stare').selectOption({ label: 'Toate' });
  await page.getByRole('button', { name: 'Aplică' }).click();
  await list.getByRole('link', { name: `Mă afectează și pe mine: Groapă de test ${tag}` }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Mă afectează și pe mine');
  await expect(page.getByText(`Groapă de test ${tag}`).first()).toBeVisible();
  await expectAccessible(page);

  const email = testEmail('harta');
  await page.getByLabel('Emailul tău').fill(email);
  await page.getByRole('button', { name: 'Susține sesizarea' }).click();
  await expect(page.getByRole('heading', { name: 'Verifică-ți emailul' })).toBeFocused();
  await page.goto(confirmLinkIn((await latestMail(request, email, 'Confirmă susținerea')).text));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Susținere confirmată');
  await page.getByRole('link', { name: 'Urmărește sesizarea' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizarea susținută de tine');
  await expect(page.getByText(`Nr. ${open.code}`)).toBeVisible();

  // Pagina unei sesizări nepublicate nu există.
  await page.goto(`${URLS.public}/demo-nord/sustine/${hidden.code}`);
  await expect(page.getByText('Sesizarea nu a fost găsită pe harta publică.')).toBeVisible();
  expect(errors).toEqual([]);
});
