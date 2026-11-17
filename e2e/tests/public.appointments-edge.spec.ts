import { expect, test, type Page } from '@playwright/test';
import {
  chooseSlot,
  confirmUrlIn,
  expireHold,
  prepareService,
  submitBooking,
} from './appointments.fixtures';
import { expectAccessible, latestMail, testEmail, URLS } from './fixtures';

/** Apasă Tab până ajunge pe elementul cerut (cel mult `max` pași); altfel testul pică. */
async function tabTo(page: Page, matches: (el: Element) => boolean, max = 40) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const ok = await page.evaluate(`(${matches.toString()})(document.activeElement)`);
    if (ok) return;
  }
  throw new Error('Elementul nu poate fi atins cu tasta Tab');
}

test('rezervare neconfirmată la timp: confirmarea e refuzată, ora se eliberează', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const service = await prepareService({ name: `Expirare E2E ${Date.now()}` });
  const email = testEmail('expirare');
  await chooseSlot(page, service);
  const chosen = await page.getByText(/Ai ales:/).textContent();
  const code = await submitBooking(page, 'Ion Întârziat', email);

  // Au trecut cele 30 de minute (simulat în bază).
  await expireHold(code);
  const mail = await latestMail(request, email, 'Confirmă programarea');
  await page.goto(confirmUrlIn(mail.text));
  await page.getByRole('button', { name: 'Confirmă programarea' }).click();
  await expect(page.getByRole('heading', { name: 'Ora nu a mai fost ținută' })).toBeVisible();
  await expectAccessible(page);

  // Ora e din nou liberă pentru altcineva.
  await chooseSlot(page, service);
  await expect(page.getByText(/Ai ales:/)).toHaveText(chosen!);
});

test('doi cetățeni aleg aceeași oră: primul o primește, al doilea află și alege alta', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const service = await prepareService({ name: `Aceeași oră E2E ${Date.now()}` });
  const first = await (await browser.newContext()).newPage();
  const second = await (await browser.newContext()).newPage();
  await chooseSlot(first, service);
  await chooseSlot(second, service);
  await expect(second.getByText(/Ai ales:/)).toHaveText(
    (await first.getByText(/Ai ales:/).textContent())!,
  );

  await submitBooking(first, 'Ana Prima', testEmail('prima'));
  await second.getByLabel('Numele și prenumele').fill('Dan Al Doilea');
  await second.getByLabel('Adresa de email').fill(testEmail('al-doilea'));
  await second.getByRole('button', { name: 'Programează-mă' }).click();
  await expect(
    second.getByText('Ora aleasă tocmai a fost luată de altcineva.', { exact: false }),
  ).toBeVisible();
  // Lista orelor s-a reîncărcat; se poate alege imediat altă oră.
  await second
    .getByRole('list', { name: /Orele libere în/ })
    .getByRole('button')
    .first()
    .click();
  await submitBooking(second, 'Dan Al Doilea', testEmail('al-doilea'));
  await first.context().close();
  await second.context().close();
});

test('programare și confirmare doar de la tastatură', async ({ page, request }) => {
  test.setTimeout(90_000);
  const service = await prepareService({ name: `Tastatură E2E ${Date.now()}` });
  const email = testEmail('tastatura');
  await page.goto(`${URLS.public}/demo-nord/programari`);

  const choose = page.getByRole('button', { name: `Alege: ${service}` });
  if (await choose.count()) {
    await tabTo(
      page,
      (el) => el.getAttribute('aria-label')?.startsWith('Alege: Tastatură') ?? false,
    );
    await page.keyboard.press('Enter');
  }
  // Focusul ajunge pe pasul 2; prima zi cu locuri e deja aleasă: Tab până la prima oră.
  await expect(page.getByRole('heading', { name: '2. Ziua și ora' })).toBeVisible();
  // Orele vin de la server: Tab abia după ce apar (altfel focusul trece de ele înainte).
  await expect(page.getByRole('list', { name: /Orele libere în/ })).toBeVisible();
  await tabTo(page, (el) => el.classList.contains('slot-time'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '3. Datele tale' })).toBeFocused();

  await page.keyboard.press('Tab');
  await page.keyboard.type('Elena Tastatură');
  await page.keyboard.press('Tab');
  await page.keyboard.type(email);
  await tabTo(page, (el) => el.textContent === 'Programează-mă');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Verifică emailul' })).toBeVisible();

  const mail = await latestMail(request, email, 'Confirmă programarea');
  await page.goto(confirmUrlIn(mail.text));
  await tabTo(page, (el) => el.textContent === 'Confirmă programarea');
  await page.keyboard.press('Enter');
  await expect(
    page.getByText('Gata, programarea este confirmată.', { exact: false }),
  ).toBeVisible();
});

test('funcția oprită: pagina de programare nu există, iar butonul nu apare', async ({ page }) => {
  await page.goto(`${URLS.public}/demo-sud`);
  await expect(page.getByRole('link', { name: 'Programări la ghișeu' })).toHaveCount(0);
  const res = await page.goto(`${URLS.public}/demo-sud/programari`);
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Pagina nu a fost găsită' })).toBeVisible();
});
