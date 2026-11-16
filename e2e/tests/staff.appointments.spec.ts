import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { eq, sql } from 'drizzle-orm';
import { E2E_PASSWORD, expectAccessible, firstLogin, testEmail, URLS } from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

test('setările programărilor: ghișeu, program, serviciu, ore libere, excepție', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const email = testEmail('admin-programari');
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    // Funcția e oprită implicit: o pornim cum ar face proprietarul platformei.
    await db.db
      .update(schema.institutions)
      .set({ features: sql`features || '{"appointments": true}'::jsonb` })
      .where(eq(schema.institutions.id, NORD));
    await db.db.insert(schema.users).values({
      institutionId: NORD,
      role: 'admin',
      name: 'Admin Programări',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }
  await firstLogin(page, email);
  await page.goto(`${URLS.staff}/setari/programari`);
  // Fără ghișee, pagina se deschide pe „Ghișee” (alte teste pot fi adăugat deja unul).
  await page.getByRole('tab', { name: 'Ghișee' }).click();
  await expect(page.getByRole('tab', { name: 'Ghișee' })).toHaveAttribute('aria-selected', 'true');
  await expectAccessible(page);

  // Ghișeu.
  const desk = `Ghișeul E2E ${Date.now()}`;
  await page.getByRole('button', { name: 'Ghișeu nou' }).click();
  await page.getByLabel('Numele ghișeului').fill(desk);
  await page.getByLabel('Unde se află (opțional)').fill('Parter');
  await page.getByRole('button', { name: 'Salvează' }).click();
  await expect(page.getByText(desk)).toBeVisible();

  // Program: luni 08:30–12:00, copiat pe toată săptămâna de lucru.
  await page.getByRole('tab', { name: 'Program și excepții' }).click();
  await page.getByLabel('Programul ghișeului').selectOption({ label: desk });
  await page
    .getByRole('listitem')
    .filter({ hasText: 'Luni' })
    .getByRole('button', { name: '+ interval' })
    .click();
  await page.getByRole('button', { name: /Copiază programul de luni/ }).click();
  await page.getByRole('button', { name: 'Salvează programul' }).click();
  await expect(page.getByText('Am salvat programul.')).toBeVisible();
  await expectAccessible(page);

  // Serviciu de 30 de minute la acest ghișeu.
  const service = `Stare civilă E2E ${Date.now()}`;
  await page.getByRole('tab', { name: 'Servicii' }).click();
  await page.getByRole('button', { name: 'Serviciu nou' }).click();
  await page.getByLabel('Numele serviciului').fill(service);
  await page.getByLabel('Cât durează o programare').selectOption('30');
  await page.getByLabel('Ce trebuie adus (opțional)').fill('Actul de identitate');
  await page.getByRole('checkbox', { name: desk }).check();
  await page.getByRole('button', { name: 'Salvează' }).click();
  const item = page.getByRole('listitem').filter({ hasText: service });
  await expect(item).toContainText('30 de minute');
  await item.getByRole('button', { name: /Vezi orele libere/ }).click();
  await expect(item.getByRole('list', { name: 'Orele libere pe zile' })).toBeVisible();
  await expectAccessible(page);

  // Excepție: o zi închisă (peste o lună).
  await page.getByRole('tab', { name: 'Program și excepții' }).click();
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel('Data').fill(day);
  await page.getByLabel('Notă (opțional)').fill('Sărbătoare E2E');
  await page.getByRole('button', { name: 'Adaugă excepția' }).click();
  await expect(page.getByText(/Sărbătoare E2E/)).toBeVisible();

  // Sărbătorile legale: ghișeele închise, cu lista din următorul an. (Alte teste opresc regula,
  // ca să nu depindă de data rulării; la final o lăsăm tot oprită.)
  const holidays = page.getByRole('checkbox', {
    name: 'Ghișeele sunt închise în sărbătorile legale',
  });
  const saveHolidays = async (on: boolean) => {
    await holidays.setChecked(on);
    await page.getByRole('button', { name: 'Salvează', exact: true }).click();
    await expect(page.getByText(/Orele libere se calculează de acum cu noua regulă/)).toBeVisible();
  };
  await saveHolidays(true);
  await page.getByText(/sărbători în următorul an/).click();
  await expect(page.getByText('Ziua Națională · Închis')).toBeVisible();
  await expectAccessible(page);
  await saveHolidays(false);

  // Textul emailurilor: contactul primăriei.
  await page.getByRole('tab', { name: 'Textul emailurilor' }).click();
  await page.getByLabel('Date de contact').fill('Tel. 0256 000 000');
  await page.getByRole('button', { name: 'Salvează' }).click();
  await expect(page.getByText(/Textul a fost salvat/)).toBeVisible();
  await expectAccessible(page);

  // Cât păstrăm datele cetățenilor.
  await page.getByRole('tab', { name: 'Date personale' }).click();
  await expect(page.getByLabel('Numărul de zile după data programării')).toHaveValue('90');
  await page.getByLabel('Numărul de zile după data programării').fill('90');
  await page.getByRole('button', { name: 'Salvează' }).click();
  await expect(page.getByText(/Ștergerea automată folosește noua perioadă/)).toBeVisible();
  await expectAccessible(page);
});
