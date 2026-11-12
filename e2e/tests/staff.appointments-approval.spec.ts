import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { eq } from 'drizzle-orm';
import {
  chooseSlot,
  confirmUrlIn,
  NORD,
  prepareService,
  submitBooking,
} from './appointments.fixtures';
import {
  E2E_PASSWORD,
  expectAccessible,
  firstLogin,
  latestMail,
  testEmail,
  URLS,
} from './fixtures';

/** Ziua (în ora României) a unei programări, după număr (date fictive, citite din bază). */
async function dayOf(code: string): Promise<string> {
  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    const [row] = await db
      .select({ startsAt: schema.appointments.startsAt })
      .from(schema.appointments)
      .where(eq(schema.appointments.code, code));
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest' }).format(row!.startsAt);
  } finally {
    await close();
  }
}

async function createAdmin(email: string) {
  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.insert(schema.users).values({
      institutionId: NORD,
      role: 'admin',
      name: 'Admin Audiențe',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await close();
  }
}

test('audiență cu aprobare: cetățeanul cere, primăria aprobă, cetățeanul primește calendarul', async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(120_000);
  const service = await prepareService({
    name: `Audiență E2E ${Date.now()}`,
    requiresApproval: true,
  });

  // Cetățeanul (în alt browser, fără cont).
  const citizen = await (await browser.newContext()).newPage();
  const email = testEmail('audienta');
  await chooseSlot(citizen, service);
  await expect(
    citizen.getByText('Programarea se aprobă de primărie.', { exact: false }),
  ).toBeVisible();
  const code = await submitBooking(citizen, 'Vasile Audiență', email);
  const mail = await latestMail(request, email, 'Confirmă programarea');
  await citizen.goto(confirmUrlIn(mail.text));
  await citizen.getByRole('button', { name: 'Confirmă programarea' }).click();
  await expect(
    citizen.getByText('Gata, cererea a ajuns la primărie.', { exact: false }),
  ).toBeVisible();
  await expect(citizen.getByText('Așteaptă aprobarea primăriei')).toBeVisible();
  const manageUrl = citizen.url().split('?')[0]!;
  await latestMail(request, email, 'a ajuns la');

  // Primăria aprobă din calendar.
  const adminEmail = testEmail('admin-audiente');
  await createAdmin(adminEmail);
  await firstLogin(page, adminEmail);
  await page.goto(`${URLS.staff}/programari?zi=${await dayOf(code)}`);
  const item = page.getByRole('listitem').filter({ hasText: 'Vasile Audiență' });
  await expect(item.getByText('Așteaptă aprobarea')).toBeVisible();
  await expectAccessible(page);
  await item.getByRole('button', { name: 'Aprobă' }).click();
  await expect(item.getByText('Confirmată')).toBeVisible();

  // Cetățeanul primește emailul cu toate detaliile și vede programarea confirmată.
  const confirmed = await latestMail(request, email, `Programarea ${code}`);
  expect(confirmed.text).toContain('Actul de identitate');
  await citizen.goto(manageUrl);
  await expect(citizen.getByText('Confirmată', { exact: true })).toBeVisible();
  await expectAccessible(citizen);
  await citizen.context().close();
});
