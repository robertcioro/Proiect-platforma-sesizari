import { expect, test } from '@playwright/test';
import { apiReport, expectAccessible, firstLogin, latestMail, URLS } from './fixtures';

test.beforeEach(async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

test('ciclul complet: validează și alocă → în lucru → rezolvată (șablon) → închisă; apoi o respingere', async ({
  page,
  request,
}) => {
  const first = await apiReport(request, 'demo-sud', { description: 'Groapă mare lângă școală' });
  const second = await apiReport(request, 'demo-sud', {
    description: 'Reclamație fără legătură cu primăria',
  });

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

  // Cetățeanul vede pasul nou pe pagina de urmărire și primește email.
  const tracking = await page.context().newPage();
  await tracking.goto(`${URLS.public}/demo-sud/urmarire/${first.trackingToken}`);
  await expect(tracking.getByText('Trimisă la Drumuri și trotuare')).toBeVisible();
  await expect(tracking.locator('.timeline__step--done')).toHaveCount(3);
  await expect(tracking.getByText('Groapă în carosabil')).toBeVisible();
  const assignedMail = await latestMail(request, first.email, 'a fost preluată');
  expect(assignedMail.text).toContain('trimisă la Drumuri și trotuare');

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

  await tracking.reload();
  await expect(tracking.getByText('Problema semnalată a fost rezolvată.')).toBeVisible();
  await expect(tracking.locator('.timeline__step--done')).toHaveCount(5);
  await expectAccessible(tracking);
  await tracking.close();
  expect((await latestMail(request, first.email, 'a fost rezolvată')).text).toContain(
    'Problema semnalată a fost rezolvată.',
  );

  // 4. Închisă.
  await detail.getByRole('button', { name: 'Închide sesizarea' }).click();
  await expect(detail.getByText('Sesizarea este închisă.')).toBeVisible();
  await expectAccessible(page);

  // 5. A doua sesizare: respinsă cu motiv.
  await page
    .getByRole('table')
    .getByRole('link', { name: 'Reclamație fără legătură cu primăria' })
    .click();
  await detail.getByRole('button', { name: 'Respinge cu motiv' }).click();
  await detail.getByRole('button', { name: 'Respinge sesizarea' }).click();
  await expect(detail.getByRole('alert')).toContainText('Scrie motivul');
  await detail
    .getByLabel('Motivul (îl văd cetățeanul și susținătorii)')
    .fill(
      'Problema nu ține de domeniul public. Te rugăm să te adresezi administratorului clădirii.',
    );
  await detail.getByRole('button', { name: 'Respinge sesizarea' }).click();
  await expect(badge).toHaveText('Respinsă');
  await expect(history).toContainText('administratorului clădirii');
  // Cetățeanul primește motivul pe email.
  expect((await latestMail(request, second.email, 'Răspuns la sesizarea')).text).toContain(
    'administratorului clădirii',
  );

  // „Alocate mie” e gol pentru acest operator (nu și-a alocat nimic).
  await page.getByRole('link', { name: 'Alocate mie' }).click();
  await expect(page.getByText('Nicio sesizare pentru acest filtru sau căutare.')).toBeVisible();
});
