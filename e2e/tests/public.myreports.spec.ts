import { expect, test } from '@playwright/test';
import { apiReport, expectAccessible, latestMail, testEmail, URLS } from './fixtures';

test('„Sesizările mele”: link pe email cu toate sesizările adresei', async ({ page, request }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
  const email = testEmail('ale-mele');
  const first = await apiReport(request, 'demo-nord', { description: 'Prima mea sesizare' }, email);
  const second = await apiReport(
    request,
    'demo-nord',
    { description: 'A doua mea sesizare' },
    email,
  );

  await page.goto(`${URLS.public}/demo-nord`);
  await page.getByRole('link', { name: 'Sesizările mele' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizările mele');
  await page.getByLabel('Adresa de email').fill(email);
  await page.getByRole('button', { name: 'Trimite-mi linkul' }).click();
  await expect(page.getByText(/ți-am trimis linkul pe email/)).toBeVisible();
  await expectAccessible(page);

  const mail = await latestMail(request, email, 'Sesizările tale');
  // Emailul cetățeanului nu apare în link.
  const url = mail.text.match(/http\S+\/sesizarile-mele\/[A-Za-z0-9_-]+/)![0];
  expect(url).not.toContain(email);

  await page.goto(url);
  await expect(page.getByRole('heading', { name: '2 sesizări trimise' })).toBeVisible();
  await expect(page.getByRole('link', { name: `Vezi sesizarea ${first.code}` })).toBeVisible();
  await expect(page.getByRole('link', { name: `Vezi sesizarea ${second.code}` })).toBeVisible();
  await expectAccessible(page);

  // De aici se deschide pagina de urmărire a fiecărei sesizări.
  await page.getByRole('link', { name: `Vezi sesizarea ${first.code}` }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizarea ta');

  // Un link modificat nu deschide nimic.
  await page.goto(`${url.slice(0, -4)}AAAA`);
  await expect(page.getByRole('heading', { name: 'Linkul nu mai este valabil' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Cere un link nou' })).toBeVisible();
});
