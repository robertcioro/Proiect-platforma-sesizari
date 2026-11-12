import { createDb, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { and, eq, sql } from 'drizzle-orm';
import { expectAccessible, latestMail, testEmail, URLS } from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

/** Un ghișeu deschis în fiecare zi 08–20 și un serviciu de 30 de minute (date fictive). */
async function prepare(): Promise<string> {
  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db
      .update(schema.institutions)
      .set({ features: sql`features || '{"appointments": true}'::jsonb` })
      .where(eq(schema.institutions.id, NORD));
    const [dept] = await db
      .select({ id: schema.departments.id })
      .from(schema.departments)
      .where(eq(schema.departments.institutionId, NORD))
      .limit(1);
    const name = `Eliberare certificat E2E ${Date.now()}`;
    const [desk] = await db
      .insert(schema.appointmentDesks)
      .values({ institutionId: NORD, name: `Ghișeul public E2E ${Date.now()}`, location: 'Parter' })
      .returning();
    await db.insert(schema.appointmentHours).values(
      [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        institutionId: NORD,
        deskId: desk!.id,
        weekday,
        startMinute: 8 * 60,
        endMinute: 20 * 60,
      })),
    );
    const [service] = await db
      .insert(schema.appointmentServices)
      .values({
        institutionId: NORD,
        name,
        durationMinutes: 30,
        bring: ['Actul de identitate'],
        departmentId: dept!.id,
        // Primul în listă.
        position: -1,
      })
      .returning();
    await db
      .insert(schema.appointmentServiceDesks)
      .values({ institutionId: NORD, serviceId: service!.id, deskId: desk!.id });
    // Serviciile E2E mai vechi nu încurcă lista.
    await db
      .update(schema.appointmentServices)
      .set({ isActive: false })
      .where(
        and(
          eq(schema.appointmentServices.institutionId, NORD),
          sql`${schema.appointmentServices.name} like 'Eliberare certificat E2E %'`,
          sql`${schema.appointmentServices.id} <> ${service!.id}`,
        ),
      );
    return name;
  } finally {
    await close();
  }
}

test('programare: serviciu, zi și oră, confirmare din email, mutare, anulare', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const service = await prepare();
  const email = testEmail('programare');

  await page.goto(`${URLS.public}/demo-nord`);
  await page.getByRole('link', { name: 'Programări la ghișeu' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Programare la ghișeu');
  await expect(
    page.getByText(/Le ștergem automat la 90 de zile după data programării/),
  ).toBeVisible();
  await expectAccessible(page);

  // Cu un singur serviciu activ, pagina îl alege direct.
  const choose = page.getByRole('button', { name: `Alege: ${service}` });
  if (await choose.count()) await choose.click();
  await expect(page.getByRole('heading', { level: 3, name: service })).toBeVisible();
  await expect(page.getByText('Actul de identitate').first()).toBeVisible();
  const days = page.getByRole('list', { name: 'Zilele' });
  await days.getByRole('button', { disabled: false }).nth(1).click();
  const times = page.getByRole('list', { name: /Orele libere în/ });
  await times.getByRole('button').first().click();
  await expect(page.getByText(/Ai ales:/)).toBeVisible();
  await expectAccessible(page);

  await page.getByLabel('Numele și prenumele').fill('Ana Popescu');
  await page.getByLabel('Adresa de email').fill(email);
  await page.getByLabel('Notă pentru ghișeu (opțional)').fill('Vin cu un însoțitor.');
  await page.getByRole('button', { name: 'Programează-mă' }).click();
  await expect(page.getByRole('heading', { name: 'Verifică emailul' })).toBeVisible();
  const code = (await page.getByText(/Numărul programării:/).textContent())!.split(': ')[1]!;
  await expectAccessible(page);

  // Linkul din email: confirmarea se face abia la apăsarea butonului.
  const confirmMail = await latestMail(request, email, 'Confirmă programarea');
  const confirmUrl = confirmMail.text.match(/http\S+\/programari\/confirma\/[A-Za-z0-9_-]+/)![0];
  expect(confirmUrl).not.toContain(email);
  await page.goto(confirmUrl);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Confirmă programarea' }).click();
  await expect(
    page.getByText('Gata, programarea este confirmată.', { exact: false }),
  ).toBeVisible();
  await expect(page.getByText(code)).toBeVisible();
  await expect(page.getByText('Confirmată', { exact: true })).toBeVisible();
  await expectAccessible(page);
  const confirmed = await latestMail(request, email, code);
  expect(confirmed.text).toContain('Actul de identitate');

  // Mutare pe altă oră.
  await page.getByRole('button', { name: 'Mută programarea' }).click();
  // O zi întreagă (azi pot fi rămas puține ore, după ora la care rulează testul).
  await page
    .getByRole('list', { name: 'Zilele' })
    .getByRole('button', { disabled: false })
    .nth(1)
    .click();
  const moveTimes = page.getByRole('list', { name: /Orele libere în/ });
  await moveTimes.getByRole('button').nth(2).click();
  await page.getByRole('button', { name: 'Mută aici' }).click();
  await expect(page.getByText('Programarea a fost mutată.', { exact: false })).toBeVisible();
  await latestMail(request, email, 'a fost mutată');

  // Anulare (formular simplu, cu întrebarea „Sigur?”).
  await page.getByText('Anulează programarea').click();
  await page.getByRole('button', { name: 'Da, anulează' }).click();
  await expect(page.getByText('Programarea a fost anulată.', { exact: false })).toBeVisible();
  await expect(page.getByText('Anulată de tine', { exact: true })).toBeVisible();
  await expectAccessible(page);

  // Un link modificat nu deschide nimic.
  await page.goto(`${page.url().split('?')[0]!.slice(0, -4)}AAAA`);
  await expect(page.getByRole('heading', { name: 'Linkul nu mai este valabil' })).toBeVisible();
});
