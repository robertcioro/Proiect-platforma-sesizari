import { expect, test } from '@playwright/test';
import {
  apiReport,
  confirmLinkIn,
  expectAccessible,
  latestMail,
  testEmail,
  URLS,
} from './fixtures';

// Plăcile hărții nu se descarcă în teste (nu încărcăm serverele OpenStreetMap din CI).
test.beforeEach(async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

test('aceeași problemă: cetățeanul susține sesizarea existentă în loc să trimită una nouă', async ({
  page,
  context,
  request,
}) => {
  // Un loc propriu acestui test (alte teste trimit sesizări în centru).
  const spot = { lat: 45.77 + Math.random() * 0.02, lng: 21.25 + Math.random() * 0.02 };
  const existing = await apiReport(request, 'demo-nord', {
    description: 'Text privat al autorului: Ion Popescu, ap. 7',
    categoryName: 'Câini fără stăpân',
    lat: spot.lat.toFixed(6),
    lng: spot.lng.toFixed(6),
    address: 'Lângă blocul autorului',
  });

  await context.grantPermissions(['geolocation']);
  // ~20 m mai la nord de sesizarea existentă.
  await context.setGeolocation({ latitude: spot.lat + 0.00018, longitude: spot.lng });
  await page.goto(`${URLS.public}/demo-nord/sesizare-noua`);
  await expect(page.getByText('Locul a fost ales pe hartă.')).toBeVisible();

  // Altă categorie: nicio propunere.
  await page.getByText('Iluminat', { exact: true }).click();
  await page.waitForTimeout(1200);
  await expect(page.getByRole('heading', { name: 'Poate a fost deja semnalată' })).toBeHidden();

  // Aceeași categorie: apare sesizarea existentă, fără textul și poza autorului.
  await page.getByText('Câini fără stăpân', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Poate a fost deja semnalată' })).toBeVisible();
  const supportButton = page.getByRole('button', {
    name: `E aceeași problemă – o susțin (${existing.code})`,
  });
  await expect(supportButton).toBeVisible();
  await expect(page.locator('.nearby')).toContainText(/la (15|20|25) m/);
  await expect(page.locator('.nearby')).not.toContainText('Popescu');
  await expect(page.locator('.nearby')).not.toContainText('blocul');
  await expectAccessible(page);
  await page.locator('.nearby').screenshot({ path: 'test-results/sesizare-similara.png' });

  await supportButton.click();
  await expect(page.getByRole('heading', { name: 'Susține sesizarea existentă' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Trimite sesizarea', exact: true })).toBeHidden();
  await expectAccessible(page);

  // Înapoi la formular și din nou, ca să verificăm că nimic nu se pierde.
  await page.getByRole('button', { name: 'Înapoi la formular' }).click();
  await expect(supportButton).toBeVisible();
  await supportButton.click();

  const email = testEmail('sustinator');
  await page.getByLabel('Emailul tău').fill(email);
  await page.getByRole('button', { name: 'Susține sesizarea' }).click();
  await expect(page.getByRole('heading', { name: 'Verifică-ți emailul' })).toBeFocused();
  await expect(page.getByText(`Ți-am trimis un email la ${email}`)).toBeVisible();
  await expectAccessible(page);
  const confirmMail = await latestMail(request, email, 'Confirmă susținerea');
  expect(confirmMail.subject).toBe(`Confirmă susținerea sesizării ${existing.code}`);
  await page.goto(confirmLinkIn(confirmMail.text));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Susținere confirmată');
  await page.getByRole('link', { name: 'Urmărește sesizarea' }).click();

  // Pagina de urmărire a susținătorului: doar pentru citit, fără datele autorului.
  await expect(page).toHaveURL(/\/demo-nord\/urmarire\/[A-Za-z0-9_-]{43}$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizarea susținută de tine');
  await expect(page.getByText(`Nr. ${existing.code}`)).toBeVisible();
  await expect(
    page.getByText('Ai susținut această sesizare. Primești pe email noutățile despre ea.'),
  ).toBeVisible();
  await expect(
    page.getByText('O persoană a confirmat că problema o afectează și pe ea.'),
  ).toBeVisible();
  await expect(page.getByRole('img', { name: 'Poza trimisă' })).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('blocul');
  await expectAccessible(page);
  await page.screenshot({ path: 'test-results/urmarire-sustinator.png', fullPage: true });

  const mail = await latestMail(request, email, 'Ai susținut');
  expect(mail.subject).toBe(`Ai susținut sesizarea ${existing.code}`);
  expect(mail.text).toContain(page.url());
});
