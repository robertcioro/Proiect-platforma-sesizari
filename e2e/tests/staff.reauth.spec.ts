import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { eq, sql } from 'drizzle-orm';
import {
  apiReport,
  E2E_PASSWORD,
  expectAccessible,
  firstLogin,
  testEmail,
  totpCode,
  URLS,
} from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

test('acțiune periculoasă după 5 minute: „Confirmă că ești tu”, apoi acțiunea continuă', async ({
  page,
  request,
}) => {
  const email = testEmail('admin-reauth');
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    const [admin] = await db.db
      .insert(schema.users)
      .values({
        institutionId: NORD,
        role: 'admin',
        name: 'Admin Reconfirmare',
        email,
        passwordHash: await hashPassword(E2E_PASSWORD),
      })
      .returning({ id: schema.users.id });
    const citizen = testEmail('cetatean-reauth');
    await apiReport(request, 'demo-nord', { description: 'Groapă pe stradă' }, citizen);

    const secret = await firstLogin(page, email);
    // Ca și cum ar fi trecut mai mult de 5 minute de la intrare.
    await db.db
      .update(schema.sessions)
      .set({ reauthAt: sql`now() - interval '10 minutes'` })
      .where(eq(schema.sessions.userId, admin!.id));

    await page.goto(`${URLS.staff}/setari/date-personale`);
    await page.getByLabel('Emailul cetățeanului').fill(citizen);
    await page.getByRole('button', { name: 'Caută' }).click();
    await expect(page.getByText(/O sesizare trimisă/)).toBeVisible();

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Descarcă datele (fișier)' }).click();
    const dialog = page.getByRole('dialog', { name: 'Confirmă că ești tu' });
    await expect(dialog).toBeVisible();
    await expectAccessible(page);

    // Un cod greșit e refuzat, iar fereastra rămâne deschisă; codul corect deblochează acțiunea.
    // (Refolosirea codului de la intrare e verificată în testele API: aici, la granița de
    // 30 de secunde, codul „vechi” poate deveni chiar următorul cod valid.)
    await dialog.getByLabel(/Codul de 6 cifre/).fill('000000');
    await dialog.getByRole('button', { name: 'Confirmă' }).click();
    await expect(dialog.getByText(/Cod incorect sau deja folosit/)).toBeVisible();
    await dialog.getByLabel(/Codul de 6 cifre/).fill(totpCode(secret, 30));
    await dialog.getByRole('button', { name: 'Confirmă' }).click();
    await expect(dialog).toBeHidden();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.json$/);
  } finally {
    await db.close();
  }
});

test('„Contul meu”: secțiunea „Chei de securitate”', async ({ page }) => {
  const email = testEmail('operator-chei');
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db.insert(schema.users).values({
      institutionId: NORD,
      role: 'operator',
      name: 'Operator Chei',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }
  await firstLogin(page, email);
  await page.goto(`${URLS.staff}/cont`);
  await expect(page.getByRole('heading', { name: 'Chei de securitate' })).toBeVisible();
  await expect(page.getByText('Nu ai încă nicio cheie de securitate.')).toBeVisible();
  await expect(page.getByLabel('Numele cheii')).toBeVisible();
  await expectAccessible(page);
});
