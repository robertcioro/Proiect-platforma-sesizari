import { expect, test } from '@playwright/test';
import { expectAccessible, URLS } from './fixtures';

test.describe('portalul cetățeanului (telefon)', () => {
  test('alege primăria, ajunge pe pagina ei, iar data viitoare primește scurtătura', async ({
    page,
  }) => {
    await page.goto(URLS.public);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Spune-ne');
    await expectAccessible(page);

    await page.getByLabel('Caută primăria').fill('sud');
    await expect(page.getByRole('status')).toHaveText('O primărie');
    await page.getByRole('link', { name: /^Primăria Demo Sud/ }).click();

    await expect(page).toHaveURL(`${URLS.public}/demo-sud`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Raportează o problemă către Primăria Demo Sud',
    );
    await expect(page.getByText('Câini fără stăpân')).toBeVisible();
    await expectAccessible(page);

    await page.getByRole('link', { name: 'Schimbă primăria' }).click();
    await expect(page.getByRole('link', { name: 'Continuă la Primăria Demo Sud' })).toBeVisible();
  });

  test('primărie inexistentă: pagină 404 în română, cu limba setată', async ({ page }) => {
    const response = await page.goto(`${URLS.public}/nu-exista`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'Pagina nu a fost găsită' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ro');
    await page.getByRole('link', { name: 'Alege o primărie' }).click();
    await expect(page).toHaveURL(`${URLS.public}/`);
  });

  test('navigare doar de la tastatură: „Sari la conținut” și linkurile primăriilor', async ({
    page,
  }) => {
    await page.goto(URLS.public);
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Sari la conținut' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
  });
});
