import { expect, test } from '@playwright/test';
import { expectAccessible, URLS } from './fixtures';

test('site-ul de prezentare: conținut, accesibilitate, demonstrații și căutarea spre portal', async ({
  page,
}) => {
  // Verificăm culorile finale, nu cele din mijlocul animațiilor de apariție.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(URLS.site);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'Oamenii vă spun ce e de reparat.',
  );
  await expect(page.getByRole('link', { name: 'Cere o demonstrație' }).first()).toBeVisible();
  await expectAccessible(page);

  // Panoul de încercat.
  const row = page
    .getByRole('listitem')
    .filter({ hasText: 'Groapă mare lângă trecerea de pietoni' });
  await row.getByRole('button', { name: 'Validează' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Validată' })).toBeVisible();

  // Jurnalul de falsificat.
  await page.getByRole('button', { name: /Modifică pe ascuns – Operatorul a validat/ }).click();
  await expect(page.getByText(/Modificare descoperită la rândul 2/)).toBeVisible();
  await expectAccessible(page);

  // Contactul din setări.
  await expect(page.getByRole('link', { name: 'contact@example.test' })).toHaveAttribute(
    'href',
    'mailto:contact@example.test',
  );

  // Căutarea duce în portal, cu textul deja completat.
  await page.getByLabel('Instituția sau localitatea').fill('Nord');
  await page.getByRole('button', { name: 'Caută' }).click();
  await expect(page).toHaveURL(new RegExp(`^${URLS.public}/\\?q=Nord`));
  await expect(page.getByRole('link', { name: /Demo Nord/ })).toBeVisible();
});

test('site-ul pe telefon: nimic nu iese din ecran; paginile legale există', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(URLS.site);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Termeni' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Termeni');
});

test('„Intră în cont”: cetățeanul merge la contul lui, personalul la panoul instituției', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(URLS.site);
  await page.getByRole('link', { name: 'Intră în cont' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Intră în cont');
  await expectAccessible(page);
  await expect(page.getByRole('link', { name: 'Intră în panoul instituției' })).toHaveAttribute(
    'href',
    `${URLS.staff}/login`,
  );
  await page.getByRole('link', { name: 'Intră în contul de cetățean' }).click();
  await expect(page).toHaveURL(`${URLS.public}/cont/intra`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Intră în cont');
});
