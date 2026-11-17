import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { E2E_PASSWORD, expectAccessible, firstLogin, testEmail, URLS } from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

test('„Aspect” în panou: din meniul lateral, ținut minte după reîncărcare', async ({ page }) => {
  const email = testEmail('aspect');
  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.insert(schema.users).values({
      institutionId: NORD,
      role: 'admin',
      name: 'Admin Aspect',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await close();
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await firstLogin(page, email);
  const switcher = page.getByRole('group', { name: 'Aspect' });
  await switcher.getByRole('radio', { name: 'Întunecat' }).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expectAccessible(page);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(switcher.getByRole('radio', { name: 'Întunecat' })).toBeChecked();

  // Modul întunecat pe paginile principale ale panoului: contrastul verificat peste tot.
  for (const path of ['/harta', '/coloane', '/rapoarte', '/setari', '/cont']) {
    await page.goto(`${URLS.staff}${path}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectAccessible(page);
  }
});
