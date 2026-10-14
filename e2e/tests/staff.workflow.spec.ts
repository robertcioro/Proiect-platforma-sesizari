import { expect, test, type APIRequestContext } from '@playwright/test';
import { expectAccessible, firstLogin, URLS } from './fixtures';

test.beforeEach(async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

async function citizenReport(request: APIRequestContext, description: string) {
  const inst = await (await request.get(`${URLS.api}/public/institutions/demo-sud`)).json();
  const res = await request.post(`${URLS.api}/public/institutions/demo-sud/reports`, {
    multipart: { categoryId: inst.categories[0].id, lat: '46.18', lng: '21.31', description },
  });
  expect(res.status()).toBe(201);
}

test('ciclul complet: validează și alocă → în lucru → rezolvată (șablon) → închisă; apoi o respingere', async ({
  page,
  request,
}) => {
  await citizenReport(request, 'Groapă mare lângă școală');
  await citizenReport(request, 'Reclamație fără legătură cu primăria');

  await firstLogin(page, 'operator@demo-sud.example.test');
  await page.getByRole('link', { name: 'Groapă mare lângă școală' }).click();
  const detail = page.getByRole('complementary', { name: 'Detaliile sesizării' });
  const badge = detail.locator('.detail__head .ui-status');

  // 1. Validează și alocă (departamentul sugerat e deja ales).
  await expect(detail.getByLabel('Departament')).toHaveValue(/.+/);
  await expect(detail.getByRole('option', { name: /\(sugerat\)/ })).toHaveCount(1);
  await detail.getByLabel('Titlu scurt (opțional)').fill('Groapă în carosabil');
  await expectAccessible(page);
  await detail.getByRole('button', { name: 'Validează și alocă' }).click();

  await expect(detail.getByRole('heading', { name: 'Groapă în carosabil' })).toBeVisible();
  await expect(badge).toHaveText('Alocată');
  const history = detail.locator('.history');
  await expect(history).toContainText('Validată');
  await expect(history).toContainText('Operator Primăria Demo Sud');
  await page.screenshot({ path: 'test-results/panou-actiuni.png', fullPage: true });

  // 2. În lucru.
  await detail.getByRole('button', { name: 'Începe lucrul' }).click();
  await expect(badge).toHaveText('În lucru');

  // 3. Rezolvată, cu răspuns-șablon (îl vede cetățeanul).
  await detail.getByRole('button', { name: 'Marchează rezolvată' }).click();
  await detail.getByLabel('Răspuns-șablon').selectOption({ label: 'Problemă rezolvată' });
  await expect(detail.getByLabel('Mesaj pentru cetățean (opțional)')).toHaveValue(
    /a fost rezolvată/,
  );
  await detail.getByRole('button', { name: 'Confirmă rezolvarea' }).click();
  await expect(history).toContainText('Mesaj către cetățean: Problema semnalată a fost rezolvată.');

  // 4. Închisă.
  await detail.getByRole('button', { name: 'Închide sesizarea' }).click();
  await expect(detail.getByText('Sesizarea este închisă.')).toBeVisible();
  await expectAccessible(page);

  // 5. A doua sesizare: respinsă cu motiv.
  await page.getByRole('link', { name: 'Reclamație fără legătură cu primăria' }).click();
  await detail.getByRole('button', { name: 'Respinge cu motiv' }).click();
  await detail.getByRole('button', { name: 'Respinge sesizarea' }).click();
  await expect(detail.getByRole('alert')).toContainText('Scrie motivul');
  await detail
    .getByLabel('Motivul (îl vede cetățeanul)')
    .fill(
      'Problema nu ține de domeniul public. Te rugăm să te adresezi administratorului clădirii.',
    );
  await detail.getByRole('button', { name: 'Respinge sesizarea' }).click();
  await expect(badge).toHaveText('Respinsă');
  await expect(history).toContainText('administratorului clădirii');

  // „Alocate mie” e gol pentru acest operator (nu și-a alocat nimic).
  await page.getByRole('link', { name: 'Alocate mie' }).click();
  await expect(page.getByText('Nicio sesizare pentru acest filtru sau căutare.')).toBeVisible();
});
