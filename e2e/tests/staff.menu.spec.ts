import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { E2E_PASSWORD, expectAccessible, firstLogin, testEmail } from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

async function createOperator(email: string) {
  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.insert(schema.users).values({
      institutionId: NORD,
      role: 'operator',
      name: 'Operator Meniu',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await close();
  }
}

test('pe telefon meniul stă sub butonul „Meniu” și se închide după alegerea unei pagini', async ({
  page,
}) => {
  const email = testEmail('operator-meniu');
  await createOperator(email);
  await page.setViewportSize({ width: 390, height: 844 });
  await firstLogin(page, email);

  const button = page.getByRole('button', { name: 'Meniu' });
  const menu = page.getByRole('navigation', { name: 'Meniu principal' });
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(menu).toBeHidden();
  await expect(page.getByRole('button', { name: 'Ieși din cont' })).toBeHidden();

  await button.click();
  await expect(page.getByRole('button', { name: 'Închide meniul' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(menu).toBeVisible();
  await expectAccessible(page);

  // După alegerea unei pagini, meniul se închide singur.
  await page.getByRole('link', { name: 'Contul meu' }).click();
  await expect(page).toHaveURL(/\/cont$/);
  await expect(page.getByRole('button', { name: 'Meniu' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
});

test('pe ecran mare meniul e mereu deschis; „Pe etape” ține de „Sesizări”', async ({ page }) => {
  const email = testEmail('operator-meniu-mare');
  await createOperator(email);
  await firstLogin(page, email);

  await expect(page.getByRole('button', { name: 'Meniu' })).toBeHidden();
  const menu = page.getByRole('navigation', { name: 'Meniu principal' });
  await expect(menu.getByRole('link', { name: 'Sesizări' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('navigation', { name: 'Vedere' })).toContainText('Pe etape');

  // Din „Pe etape”, meniul arată tot „Sesizări” ca pagina curentă.
  await page
    .getByRole('navigation', { name: 'Vedere' })
    .getByRole('link', { name: 'Pe etape' })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizări pe etape');
  await expect(menu.getByRole('link', { name: 'Sesizări' })).toHaveAttribute(
    'aria-current',
    'page',
  );
});
