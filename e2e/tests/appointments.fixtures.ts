import { createDb, schema } from '@sesizo/db';
import { expect, type Page } from '@playwright/test';
import { eq, sql } from 'drizzle-orm';
import { URLS } from './fixtures';

export const NORD = '00000000-0000-4000-8000-00000000a001';

/**
 * Un serviciu de programări nou (date fictive), pe un ghișeu al lui, deschis în fiecare zi 08–20,
 * la Primăria Demo Nord, cu funcția „Programări” pornită. Întoarce numele serviciului.
 */
export async function prepareService(opts: { name: string; requiresApproval?: boolean }) {
  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db
      .update(schema.institutions)
      // Zilele sunt socotite de azi: fără sărbători, ca testele să nu depindă de data rulării.
      .set({
        features: sql`features || '{"appointments": true}'::jsonb`,
        settings: sql`jsonb_set(settings, '{appointments}', coalesce(settings->'appointments', '{}'::jsonb) || '{"holidaysClosed": false}'::jsonb)`,
      })
      .where(eq(schema.institutions.id, NORD));
    const [dept] = await db
      .select({ id: schema.departments.id })
      .from(schema.departments)
      .where(eq(schema.departments.institutionId, NORD))
      .limit(1);
    const [desk] = await db
      .insert(schema.appointmentDesks)
      .values({ institutionId: NORD, name: `Ghișeul ${opts.name}`, location: 'Parter' })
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
        name: opts.name,
        durationMinutes: 30,
        bring: ['Actul de identitate'],
        departmentId: dept!.id,
        requiresApproval: opts.requiresApproval ?? false,
      })
      .returning();
    await db
      .insert(schema.appointmentServiceDesks)
      .values({ institutionId: NORD, serviceId: service!.id, deskId: desk!.id });
    return opts.name;
  } finally {
    await close();
  }
}

/** Schimbă direct în bază (date fictive), pentru cazuri greu de așteptat în timp real. */
export async function expireHold(code: string) {
  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db
      .update(schema.appointments)
      .set({ holdExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.appointments.code, code));
  } finally {
    await close();
  }
}

/** Deschide pagina de programare și alege serviciul, a doua zi cu locuri și ora dată. */
export async function chooseSlot(page: Page, service: string, timeIndex = 0) {
  await page.goto(`${URLS.public}/demo-nord/programari`);
  const choose = page.getByRole('button', { name: `Alege: ${service}` });
  if (await choose.count()) await choose.click();
  await expect(page.getByRole('heading', { level: 3, name: service })).toBeVisible();
  await page
    .getByRole('list', { name: 'Zilele' })
    .getByRole('button', { disabled: false })
    .nth(1)
    .click();
  await page
    .getByRole('list', { name: /Orele libere în/ })
    .getByRole('button')
    .nth(timeIndex)
    .click();
  await expect(page.getByText(/Ai ales:/)).toBeVisible();
}

/** Completează datele și trimite; întoarce numărul programării. */
export async function submitBooking(page: Page, name: string, email: string): Promise<string> {
  await page.getByLabel('Numele și prenumele').fill(name);
  await page.getByLabel('Adresa de email').fill(email);
  await page.getByRole('button', { name: 'Programează-mă' }).click();
  await expect(page.getByRole('heading', { name: 'Verifică emailul' })).toBeVisible();
  return (await page.getByText(/Numărul programării:/).textContent())!.split(': ')[1]!.trim();
}

export const confirmUrlIn = (text: string) =>
  text.match(/http\S+\/programari\/confirma\/[A-Za-z0-9_-]+/)![0];
