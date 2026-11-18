import { createDb, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { eq, sql } from 'drizzle-orm';
import { expectAccessible, latestMail, testEmail, URLS } from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

test.beforeEach(async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

/** Harta orașului pornită și câteva puncte (date fictive), puse direct în bază. */
async function prepare(tag: string) {
  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db
      .update(schema.institutions)
      .set({ features: sql`features || '{"cityMap": true}'::jsonb` })
      .where(eq(schema.institutions.id, NORD));
    const base = { institutionId: NORD, location: { x: 21.2257, y: 45.7537 } };
    const [outage] = await db
      .insert(schema.mapItems)
      .values({
        ...base,
        kind: 'outage',
        utility: 'water',
        title: `Fără apă ${tag}`,
        description: 'Țeavă spartă. Apa revine diseară.',
        address: 'Str. Morii, între nr. 2 și 40',
        radiusMeters: 300,
      })
      .returning();
    await db.insert(schema.mapItems).values([
      { ...base, kind: 'works', title: `Asfaltare ${tag}`, status: 'planned' },
      { ...base, kind: 'event', title: `Ascuns ${tag}`, isPublic: false },
    ]);
    return outage!.id;
  } finally {
    await close();
  }
}

test('harta orașului pentru cetățeni: „Acum în oraș”, straturi pe hartă, pagina unei avarii', async ({
  page,
}) => {
  const tag = String(Date.now());
  const id = await prepare(tag);

  await page.goto(`${URLS.public}/demo-nord`);
  const now = page.getByRole('region', { name: 'Acum în oraș' });
  await expect(now.getByRole('link', { name: `Fără apă ${tag}` })).toBeVisible();
  await expect(now).toContainText('Avarie · Apă');
  // Ce e doar „în plan” sau ascuns nu apare la „Acum”.
  await expect(now.getByText(`Asfaltare ${tag}`)).toHaveCount(0);
  await expectAccessible(page);

  await page.goto(`${URLS.public}/demo-nord/harta`);
  const layer = page.getByRole('checkbox', { name: 'Avarie' });
  await expect(layer).toBeChecked();
  // Doar stratul „Avarie”: punctele apropiate se pot aduna într-o bulă, deci numărăm semnele.
  const markers = page.locator('.leaflet-marker-icon');
  for (const other of ['Sesizări', 'Lucrare']) {
    await page.getByRole('checkbox', { name: other }).uncheck();
  }
  await expect(markers.first()).toBeVisible();
  await expect(page.getByRole('link', { name: `Asfaltare ${tag}` })).toBeVisible();
  await expect(page.getByText(`Ascuns ${tag}`)).toHaveCount(0);
  await expectAccessible(page);
  await layer.uncheck();
  await expect(markers).toHaveCount(0);

  await page.getByRole('link', { name: `Fără apă ${tag}` }).click();
  await expect(page).toHaveURL(new RegExp(`/demo-nord/harta/punct/${id}`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Fără apă ${tag}`);
  await expect(page.getByText('Țeavă spartă. Apa revine diseară.')).toBeVisible();
  await expect(page.getByText(/Zona: 300 m în jur/)).toBeVisible();
  await expectAccessible(page);
});

test('„Anunță-mă pentru zona mea”: abonare, confirmare din email, renunțare', async ({
  page,
  request,
}) => {
  await prepare(String(Date.now()));
  const email = testEmail('zona');
  await page.goto(`${URLS.public}/demo-nord/harta`);
  await page.getByRole('button', { name: 'Anunță-mă când apare ceva în zona mea' }).click();
  await expect(page.getByRole('heading', { name: 'Anunță-mă pentru zona mea' })).toBeFocused();
  await page.getByLabel('Cât de mare e zona').selectOption({ label: '1 km în jur' });
  await page.getByRole('button', { name: 'Anunță-mă', exact: true }).click();
  await expect(page.getByText('Adresa de email nu pare corectă.')).toBeVisible();
  await page.getByLabel('Adresa de email').fill(email);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Anunță-mă', exact: true }).click();
  await expect(page.getByText(`Ți-am trimis un email la ${email}`)).toBeVisible();

  const mail = await latestMail(request, email, 'Confirmă: anunțuri');
  const link = (kind: string) =>
    mail.text.match(new RegExp(`http\\S+/harta/anunta/${kind}/[A-Za-z0-9_-]+`))![0];
  await page.goto(link('confirma'));
  await page.getByRole('button', { name: 'Confirmă' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Gata, te anunțăm');
  await expectAccessible(page);

  await page.goto(link('renunta'));
  await page.getByRole('button', { name: 'Nu mai vreau' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Gata, ți-am șters abonarea');
});
