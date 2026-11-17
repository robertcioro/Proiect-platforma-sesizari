import { expect, test } from '@playwright/test';
import { expectAccessible, URLS } from './fixtures';

const bg = (page: import('@playwright/test').Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test('„Aspect”: Luminos chiar pe un telefon cu modul întunecat; Întunecat ținut minte; Automat', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(`${URLS.public}/demo-nord`);
  const auto = await bg(page);

  await page.getByRole('radio', { name: 'Luminos' }).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect.poll(() => bg(page)).not.toBe(auto);
  const light = await bg(page);
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Luminos' })).toBeChecked();
  expect(await bg(page)).toBe(light);
  await expectAccessible(page);

  // Întunecat ales pe un dispozitiv luminos.
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('radio', { name: 'Întunecat' }).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(() => bg(page)).toBe(auto);
  await expectAccessible(page);

  // Automat: din nou ca dispozitivul (luminos aici), fără alegere ținută minte.
  await page.getByRole('radio', { name: 'Automat' }).check();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /./);
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Automat' })).toBeChecked();
  expect(await bg(page)).toBe(light);

  // Modul întunecat pe paginile principale ale portalului: contrastul verificat peste tot.
  await page.getByRole('radio', { name: 'Întunecat' }).check();
  for (const path of [
    '/',
    '/demo-nord/harta',
    '/demo-nord/sesizare-noua',
    '/demo-nord/date-personale',
  ]) {
    await page.goto(`${URLS.public}${path}`);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expectAccessible(page);
  }
});
