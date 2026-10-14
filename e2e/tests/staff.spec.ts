import { expect, test } from '@playwright/test';
import { E2E_PASSWORD, expectAccessible, totpCode, URLS } from './fixtures';

test.describe('aplicația de personal (desktop)', () => {
  test('prima autentificare cu activare 2FA, apoi login cu cod, apoi logout', async ({ page }) => {
    await page.goto(URLS.staff);
    // Fără sesiune: trimis la login.
    await expect(page).toHaveURL(`${URLS.staff}/login`);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
    await expectAccessible(page);

    await page.getByLabel('Email').fill('admin@demo-nord.example.test');
    await page.getByLabel('Parola').fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Continuă' }).click();

    // Activare 2FA: cod QR + cheia scrisă.
    await expect(
      page.getByRole('heading', { name: 'Activează autentificarea în doi pași' }),
    ).toBeFocused();
    await expect(
      page.getByRole('img', { name: 'Cod QR pentru aplicația de autentificare' }),
    ).toBeVisible();
    await expectAccessible(page);
    const secret = (await page.locator('.secret').textContent())!.trim();

    await page.getByLabel(/Codul de 6 cifre/).fill(totpCode(secret));
    await page.getByRole('button', { name: 'Confirmă' }).click();

    await expect(page).toHaveURL(`${URLS.staff}/`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Bun venit, Admin Primăria Demo Nord!',
    );
    await expect(page.getByText('Administrator')).toBeVisible();
    await expectAccessible(page);

    await page.getByRole('button', { name: 'Ieși din cont' }).click();
    await expect(page).toHaveURL(`${URLS.staff}/login`);

    // A doua autentificare: direct codul (următorul interval, ca să nu fie refolosit cel de mai sus).
    await page.getByLabel('Email').fill('admin@demo-nord.example.test');
    await page.getByLabel('Parola').fill(E2E_PASSWORD);
    await page.getByRole('button', { name: 'Continuă' }).click();
    await expect(page.getByRole('heading', { name: 'Autentificare în doi pași' })).toBeVisible();
    await page.getByLabel(/Codul de 6 cifre/).fill(totpCode(secret, 30));
    await page.getByRole('button', { name: 'Confirmă' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Bun venit, Admin Primăria Demo Nord!',
    );
  });

  test('parolă greșită: mesaj de eroare anunțat, fără acces', async ({ page }) => {
    await page.goto(`${URLS.staff}/login`);
    await page.getByLabel('Email').fill('operator@demo-sud.example.test');
    await page.getByLabel('Parola').fill('gresita');
    await page.getByRole('button', { name: 'Continuă' }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Email sau parolă incorecte' }),
    ).toBeVisible();
    await page.goto(URLS.staff);
    await expect(page).toHaveURL(`${URLS.staff}/login`);
  });
});
