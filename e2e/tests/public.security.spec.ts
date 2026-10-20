import { expect, test, type Page } from '@playwright/test';
import { URLS } from './fixtures';

/** Orice blocare făcută de CSP (sau eroare JavaScript) e o problemă: fie atac, fie regulă greșită. */
function watchViolations(page: Page) {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text());
  });
  page.on('pageerror', (e) => problems.push(e.message));
  return problems;
}

test('antete de securitate pe portal și panou; nicio blocare CSP pe paginile principale', async ({
  page,
  request,
}) => {
  const problems = watchViolations(page);
  for (const url of [
    `${URLS.public}/`,
    `${URLS.public}/demo-nord`,
    `${URLS.public}/demo-nord/sesizare-noua`,
    `${URLS.public}/demo-nord/harta`,
    `${URLS.public}/demo-nord/date-personale`,
    `${URLS.staff}/login`,
  ]) {
    const res = await page.goto(url);
    const h = res!.headers();
    expect(h['content-security-policy'], url).toMatch(
      /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/,
    );
    expect(h['content-security-policy'], url).toContain("frame-ancestors 'none'");
    expect(h['content-security-policy'], url).not.toContain('unsafe-eval');
    expect(h['x-frame-options'], url).toBe('DENY');
    expect(h['x-content-type-options'], url).toBe('nosniff');
    expect(h['referrer-policy'], url).toBe('strict-origin-when-cross-origin');
    expect(h['cross-origin-resource-policy'], url).toBe('same-origin');
    expect(h['x-powered-by'], url).toBeUndefined();
    // Scripturile aplicației poartă cheia unică (nonce); pagina e interactivă.
    await expect(page.locator('script[nonce]').first()).toBeAttached();
  }
  // Harta (Leaflet) și formularul funcționează sub CSP.
  await page.goto(`${URLS.public}/demo-nord/sesizare-noua`);
  await expect(page.locator('.leaflet-container').first()).toBeVisible();
  expect(problems).toEqual([]);

  // Cheia e diferită la fiecare cerere.
  const a = (await request.get(`${URLS.public}/demo-nord`)).headers()['content-security-policy'];
  const b = (await request.get(`${URLS.public}/demo-nord`)).headers()['content-security-policy'];
  expect(a).not.toBe(b);

  // API-ul: antetele lui (helmet), fără „X-Powered-By”.
  const api = await request.get(`${URLS.api}/health`);
  expect(api.headers()['x-content-type-options']).toBe('nosniff');
  expect(api.headers()['x-powered-by']).toBeUndefined();
});

test('fără JavaScript, formularele nu pun parola sau emailul în adresa paginii', async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`${URLS.staff}/login`);
  await page.getByLabel('Email').fill('cineva@example.test');
  await page.getByLabel('Parola').fill('o-parola-secreta-de-test');
  await page.getByRole('button', { name: 'Continuă' }).click();
  await page.waitForLoadState();
  expect(page.url()).not.toContain('parola-secreta');
  expect(page.url()).not.toContain('example.test');

  await page.goto(`${URLS.public}/demo-nord/am-un-cod`);
  await page.getByLabel('Emailul folosit la trimitere').fill('cetatean@example.test');
  await page.getByRole('button', { name: 'Trimite-mi linkul' }).click();
  await page.waitForLoadState();
  expect(page.url()).not.toContain('example.test');
  await context.close();
});
