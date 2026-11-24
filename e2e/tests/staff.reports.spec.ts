import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { apiReport, expectAccessible, firstLogin, URLS } from './fixtures';

test.beforeEach(async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

test('cetățeanul trimite → operatorul vede sesizarea, cu poză, hartă și contact', async ({
  page,
  request,
}) => {
  // 1. Cetățeanul trimite o sesizare (prin API, exact ca formularul: email confirmat cu cod).
  const photo = await sharp({
    create: { width: 800, height: 600, channels: 3, background: '#556b2f' },
  })
    .jpeg()
    .toBuffer();
  const { code } = await apiReport(
    request,
    'demo-nord',
    {
      categoryName: 'Iluminat',
      description: 'Stâlp de iluminat căzut pe trotuar',
      address: 'Bd. Republicii 3',
      name: 'Ion Testescu',
    },
    'cetatean.e2e@example.test',
    photo,
  );
  // O sesizare la ALTĂ primărie (Sud), care nu trebuie să apară la Nord.
  await apiReport(request, 'demo-sud', { description: 'Sesizare a primăriei Sud' });

  // 2. Operatorul se autentifică (prima dată: activează 2FA).
  await firstLogin(page, 'operator@demo-nord.example.test');
  await expect(page.getByRole('region', { name: 'Situația pe scurt' })).toContainText('Noi azi');
  // Salutul cu rezumatul zilei și mini-graficele pe 7 zile (cu cifrele pentru cititoare de ecran).
  await expect(page.getByText(/^Bună (dimineața|ziua|seara),/)).toBeVisible();
  await expect(page.getByRole('img', { name: /^Primite în ultimele 7 zile: / })).toBeVisible();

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
  await expect(detail).toContainText('Ion Testescu');
  // „Ce faci acum” e sus, cu pasul următor; cele două termene au nume clare.
  await expect(detail.getByRole('heading', { name: 'Ce faci acum' })).toBeVisible();
  await expect(detail).toContainText('Verifică poza, locul și descrierea.');
  await expect(detail).toContainText('Termen intern');
  await expect(detail).toContainText('30 de zile de la înregistrare');
  await expect(detail).not.toContainText('Coordonate');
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
  await page.getByRole('link', { name: 'Termen depășit', exact: true }).click();
  await expect(page.getByText('Nicio sesizare pentru acest filtru sau căutare.')).toBeVisible();
  await page.getByRole('link', { name: 'Toate', exact: true }).click();
  // Așteptăm să se aplice filtrul „Toate” înainte de căutare (altfel căutarea păstrează filtrul vechi).
  await expect(page.getByRole('link', { name: 'Toate', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.getByLabel('Caută după număr, adresă sau descriere').fill(code);
  await page.getByRole('button', { name: 'Caută' }).click();
  await expect(page.getByRole('row')).toHaveCount(2); // antet + sesizarea
});

test('fiecare primărie își vede sesizările; executantul are doar vederea de teren', async ({
  page,
  request,
}) => {
  await apiReport(request, 'demo-sud', { description: 'Groapă pe strada principală din Sud' });

  await firstLogin(page, 'admin@demo-sud.example.test');
  await expect(
    page.getByRole('row', { name: /Groapă pe strada principală din Sud/ }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Ieși din cont' }).click();
  await expect(page).toHaveURL(`${URLS.staff}/login`);

  // Executantul ajunge la propria vedere („Lucrările mele”), nu la lista generală a primăriei.
  await firstLogin(page, 'teren@demo-nord.example.test', 'Lucrările mele');
  await expect(page).toHaveURL(`${URLS.staff}/teren`);
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(page.getByText('Groapă pe strada principală din Sud')).toHaveCount(0);
});
