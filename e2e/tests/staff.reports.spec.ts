import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { expectAccessible, firstLogin, URLS } from './fixtures';

test.beforeEach(async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

test('cetățeanul trimite → operatorul vede sesizarea, cu poză, hartă și contact', async ({
  page,
  request,
}) => {
  // 1. Cetățeanul trimite o sesizare (direct prin API-ul public, ca formularul).
  const photo = await sharp({
    create: { width: 800, height: 600, channels: 3, background: '#556b2f' },
  })
    .jpeg()
    .toBuffer();
  const institution = await (await request.get(`${URLS.api}/public/institutions/demo-nord`)).json();
  const lighting = institution.categories.find((c: { name: string }) => c.name === 'Iluminat');
  const sent = await request.post(`${URLS.api}/public/institutions/demo-nord/reports`, {
    multipart: {
      categoryId: lighting.id,
      lat: '45.7561',
      lng: '21.2287',
      description: 'Stâlp de iluminat căzut pe trotuar',
      address: 'Bd. Republicii 3',
      email: 'cetatean.e2e@example.test',
      photo: { name: 'p.jpg', mimeType: 'image/jpeg', buffer: photo },
    },
  });
  expect(sent.status()).toBe(201);
  const { code } = await sent.json();

  // O sesizare la ALTĂ primărie (Sud), care nu trebuie să apară la Nord.
  const sud = await (await request.get(`${URLS.api}/public/institutions/demo-sud`)).json();
  const other = await request.post(`${URLS.api}/public/institutions/demo-sud/reports`, {
    multipart: {
      categoryId: sud.categories[0].id,
      lat: '46.18',
      lng: '21.31',
      description: 'Sesizare a primăriei Sud',
    },
  });
  expect(other.status()).toBe(201);

  // 2. Operatorul se autentifică (prima dată: activează 2FA).
  await firstLogin(page, 'operator@demo-nord.example.test');
  await expect(page.getByRole('region', { name: 'Situația pe scurt' })).toContainText('Noi azi');

  // 3. Sesizarea apare în listă, cu titlul din descriere și statusul „Nouă”.
  const row = page.getByRole('row', { name: /Stâlp de iluminat căzut pe trotuar/ });
  await expect(row).toContainText(code);
  await expect(row).toContainText('Bd. Republicii 3');
  await expect(row).toContainText('Nouă');
  await expect(page.getByText('Sesizare a primăriei Sud')).toHaveCount(0);
  await expectAccessible(page);

  // 4. Detaliul: poza (încărcată prin API cu sesiunea), contactul, termenul.
  await page.getByRole('link', { name: 'Stâlp de iluminat căzut pe trotuar' }).click();
  const detail = page.getByRole('complementary', { name: 'Detaliile sesizării' });
  await expect(detail).toContainText(`Nr. ${code}`);
  await expect(detail.getByRole('link', { name: 'cetatean.e2e@example.test' })).toBeVisible();
  const img = detail.getByRole('img', { name: 'Poza trimisă de cetățean' });
  await expect(img).toBeVisible();
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);
  await expectAccessible(page);
  await page.screenshot({ path: 'test-results/panou-operator.png', fullPage: true });

  // 5. Filtre și căutare.
  await page.getByRole('link', { name: 'De validat' }).click();
  await expect(page.getByRole('row', { name: /Stâlp de iluminat/ })).toBeVisible();
  await page.getByRole('link', { name: 'Termen depășit' }).click();
  await expect(page.getByText('Nicio sesizare pentru acest filtru sau căutare.')).toBeVisible();
  await page.getByRole('link', { name: 'Toate' }).click();
  await page.getByLabel('Caută după număr, adresă sau descriere').fill(code);
  await page.getByRole('button', { name: 'Caută' }).click();
  await expect(page.getByRole('row')).toHaveCount(2); // antet + sesizarea
});

test('fiecare primărie își vede sesizările; executantul nu are încă lista generală', async ({
  page,
  request,
}) => {
  const sud = await (await request.get(`${URLS.api}/public/institutions/demo-sud`)).json();
  const sent = await request.post(`${URLS.api}/public/institutions/demo-sud/reports`, {
    multipart: {
      categoryId: sud.categories[0].id,
      lat: '46.18',
      lng: '21.31',
      description: 'Groapă pe strada principală din Sud',
    },
  });
  expect(sent.status()).toBe(201);

  await firstLogin(page, 'admin@demo-sud.example.test');
  await expect(
    page.getByRole('row', { name: /Groapă pe strada principală din Sud/ }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Ieși din cont' }).click();
  await expect(page).toHaveURL(`${URLS.staff}/login`);

  await firstLogin(page, 'teren@demo-nord.example.test');
  await expect(
    page.getByText('Lista de lucrări pentru echipele din teren va fi disponibilă în curând.'),
  ).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
});
