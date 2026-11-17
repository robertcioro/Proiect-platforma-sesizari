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

    // Codurile de recuperare: o singură dată; „Continuă” doar după „Am salvat”.
    await expect(
      page.getByRole('heading', { name: 'Păstrează codurile de recuperare' }),
    ).toBeFocused();
    const codes = await page
      .getByRole('list', { name: 'Codurile de recuperare' })
      .locator('code')
      .allTextContents();
    expect(codes).toHaveLength(10);
    await expect(page.getByRole('button', { name: 'Descarcă' })).toBeVisible();
    await expectAccessible(page);
    await expect(page.getByRole('button', { name: 'Continuă' })).toBeDisabled();
    await page.getByLabel('Am salvat codurile într-un loc sigur').check();
    await page.getByRole('button', { name: 'Continuă' }).click();

    await expect(page).toHaveURL(`${URLS.staff}/`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizări');
    await expect(page.getByText('Admin Primăria Demo Nord')).toBeVisible();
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
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizări');

    // Fără telefon: cu un cod de recuperare (merge o singură dată).
    const viaRecovery = async (code: string) => {
      await page.getByRole('button', { name: 'Ieși din cont' }).click();
      await expect(page).toHaveURL(`${URLS.staff}/login`);
      await page.getByLabel('Email').fill('admin@demo-nord.example.test');
      await page.getByLabel('Parola').fill(E2E_PASSWORD);
      await page.getByRole('button', { name: 'Continuă' }).click();
      await page.getByRole('button', { name: 'Nu am telefonul la mine' }).click();
      await expect(
        page.getByRole('heading', { name: 'Intră cu un cod de recuperare' }),
      ).toBeFocused();
      await page.getByLabel('Codul de recuperare').fill(code);
      await page.getByRole('button', { name: 'Confirmă' }).click();
    };
    await viaRecovery(codes[0]!.toLowerCase());
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizări');

    // „Contul meu”: câte au rămas; coduri noi (cele vechi nu mai merg).
    await page.goto(`${URLS.staff}/cont`);
    await expect(page.getByText('Mai ai 9 coduri din 10.')).toBeVisible();
    await expectAccessible(page);
    page.once('dialog', (d) => void d.accept());
    await page.getByRole('button', { name: 'Generează coduri noi' }).click();
    await expect(page.getByText(/Codurile noi sunt mai jos/)).toBeVisible();
    const fresh = await page
      .getByRole('list', { name: 'Codurile de recuperare' })
      .locator('code')
      .allTextContents();
    expect(fresh).toHaveLength(10);

    await viaRecovery(codes[1]!);
    await expect(page.getByRole('alert').filter({ hasText: 'Cod incorect' })).toBeVisible();
    await page.getByLabel('Codul de recuperare').fill(fresh[0]!);
    await page.getByRole('button', { name: 'Confirmă' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizări');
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
