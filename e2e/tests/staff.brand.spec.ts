import { expect, test } from '@playwright/test';
import { URLS } from './fixtures';

// Logo-ul produsului vine din configurare (PRODUCT_BRAND); fără el, apare numele ca text.
test('logo-ul produsului: pe pagina de intrare și pe portal; doar fișierele permise', async ({
  page,
  request,
}) => {
  const product = process.env.PRODUCT_NAME ?? 'Sesizo';
  const withLogo = Boolean(process.env.PRODUCT_BRAND);

  await page.goto(`${URLS.staff}/login`);
  if (withLogo) {
    const logo = page.getByRole('img', { name: product });
    await expect(logo).toBeVisible();
    await expect(logo).toHaveAttribute('src', '/brand/logo-compact.svg');
    expect(await logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', /\/brand\/icon\.svg/);
  } else {
    await expect(page.getByText(product, { exact: true })).toBeVisible();
  }

  for (const base of [URLS.staff, URLS.public]) {
    const ok = await request.get(`${base}/brand/icon.svg`);
    expect(ok.status()).toBe(withLogo ? 200 : 404);
    if (withLogo) expect(ok.headers()['content-type']).toContain('image/svg+xml');
    for (const bad of ['../.env', '..%2F..%2F.env', 'secret.txt', 'logo.png']) {
      expect((await request.get(`${base}/brand/${bad}`)).status()).toBe(404);
    }
  }

  await page.goto(URLS.public);
  if (withLogo) await expect(page.getByRole('img', { name: product })).toBeVisible();
});
