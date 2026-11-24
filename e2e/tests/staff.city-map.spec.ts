import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { eq, sql } from 'drizzle-orm';
import { E2E_PASSWORD, expectAccessible, firstLogin, testEmail, URLS } from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

test.beforeEach(async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

async function prepare(email: string) {
  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db
      .update(schema.institutions)
      .set({ features: sql`features || '{"cityMap": true}'::jsonb` })
      .where(eq(schema.institutions.id, NORD));
    await db.insert(schema.users).values({
      institutionId: NORD,
      role: 'admin',
      name: 'Admin Hartă',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await close();
  }
}

test('harta orașului în panou: avarie nouă pe hartă, ca strat; apoi încheiată', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const email = testEmail('admin-harta-oras');
  await prepare(email);
  await firstLogin(page, email);
  const title = `Fără apă pe strada Morii ${Date.now()}`;

  // Meniul are „Harta orașului” (marcată ca pagina curentă); „Hartă” e doar în vederile sesizărilor.
  const menu = page.getByRole('navigation', { name: /Meniu/ });
  await expect(menu.getByRole('link', { name: 'Hartă', exact: true })).toHaveCount(0);
  await menu.getByRole('link', { name: 'Harta orașului' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harta orașului');
  await expect(menu.getByRole('link', { name: 'Harta orașului' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  // Harta sesizărilor ține tot de „Sesizări” în meniu.
  await page
    .getByRole('navigation', { name: 'Vedere' })
    .getByRole('link', { name: 'Hartă' })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizări pe hartă');
  await expect(menu.getByRole('link', { name: 'Sesizări' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.getByRole('link', { name: 'Harta orașului' }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harta orașului');

  await page.getByRole('button', { name: '+ Adaugă pe hartă' }).click();
  await page.getByRole('radio', { name: 'Avarie' }).check();
  await page.getByLabel('Ce e afectat').selectOption({ label: 'Apă' });
  await page.getByLabel('Titlu').fill(title);
  await page.getByLabel('Adresa sau zona (opțional)').fill('Str. Morii, între nr. 2 și 40');
  await page.getByLabel('Zona afectată').selectOption({ label: '300 m în jur' });
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Salvează' }).click();
  await expect(page.getByText('Am salvat.')).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: title });
  await expect(row).toContainText('Avarie · Apă · În desfășurare');

  // Pe hartă: stratul „Avarie”, cu punctul lui; se poate opri.
  await page.goto(`${URLS.staff}/harta`);
  const layer = page.getByRole('checkbox', { name: 'Avarie' });
  await expect(layer).toBeChecked();
  // Doar stratul „Avarie” (punctele apropiate se pot aduna într-o bulă): numărăm semnele.
  const markers = page.locator('.leaflet-marker-icon');
  for (const other of ['Sesizări', 'Anunț', 'Lucrare', 'Investiție', 'Eveniment', 'Obiectiv']) {
    const box = page.getByRole('checkbox', { name: other, exact: true });
    if (await box.count()) await box.uncheck();
  }
  await expect(markers.first()).toBeVisible();
  await expectAccessible(page);
  await layer.uncheck();
  await expect(markers).toHaveCount(0);

  // Încheiată: dispare de pe hartă.
  await page.goto(`${URLS.staff}/harta/puncte`);
  await page
    .getByRole('listitem')
    .filter({ hasText: title })
    .getByRole('button', { name: 'Încheie' })
    .click();
  await expect(page.getByRole('listitem').filter({ hasText: title })).toContainText('Încheiat');
});
