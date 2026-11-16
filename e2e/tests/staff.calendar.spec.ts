import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { eq, sql } from 'drizzle-orm';
import {
  E2E_PASSWORD,
  expectAccessible,
  firstLogin,
  latestMail,
  testEmail,
  URLS,
} from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

/** Un operator în departamentul serviciului și trei programări mâine (date fictive). */
async function prepare(tag: string) {
  const { db, close } = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db
      .update(schema.institutions)
      .set({ features: sql`features || '{"appointments": true}'::jsonb` })
      .where(eq(schema.institutions.id, NORD));
    const [dept] = await db
      .insert(schema.departments)
      .values({ institutionId: NORD, name: `Registratură E2E ${tag}` })
      .returning();
    const email = testEmail('operator-programari');
    await db.insert(schema.users).values({
      institutionId: NORD,
      role: 'operator',
      name: 'Operator Programări',
      email,
      departmentId: dept!.id,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
    const [desk] = await db
      .insert(schema.appointmentDesks)
      .values({ institutionId: NORD, name: `Ghișeul calendar ${tag}`, location: 'Etaj 1' })
      .returning();
    const [service] = await db
      .insert(schema.appointmentServices)
      .values({
        institutionId: NORD,
        name: `Registratură ${tag}`,
        durationMinutes: 30,
        departmentId: dept!.id,
      })
      .returning();
    await db
      .insert(schema.appointmentServiceDesks)
      .values({ institutionId: NORD, serviceId: service!.id, deskId: desk!.id });
    // Mâine, la ore fixe (08:00 UTC = dimineața în România): aceeași zi oricând rulează testul.
    const day = startDay(Date.now() + 86_400_000);
    const base = Date.parse(`${day}T08:00:00Z`);
    const people = [
      { name: `Maria ${tag}`, status: 'confirmed' as const },
      { name: `Ion ${tag}`, status: 'awaiting_approval' as const },
      { name: `Elena ${tag}`, status: 'confirmed' as const },
    ];
    const emails: string[] = [];
    for (const [i, p] of people.entries()) {
      const startsAt = new Date(base + i * 30 * 60_000);
      const to = testEmail(`cetatean-${i}`);
      emails.push(to);
      await db.insert(schema.appointments).values({
        institutionId: NORD,
        code: `P-E2E-${tag}-${i}`,
        serviceId: service!.id,
        deskId: desk!.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 30 * 60_000),
        status: p.status,
        name: p.name,
        email: to,
        phone: '0722 000 000',
      });
    }
    return { email, day, emails };
  } finally {
    await close();
  }
}

const startDay = (ms: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest' }).format(new Date(ms));

test('calendarul programărilor: a venit, finalizat, aprobă, anulează cu mesaj, blocare', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const tag = String(Date.now());
  const { email, day, emails } = await prepare(tag);
  await firstLogin(page, email);
  await page.getByRole('link', { name: 'Programări' }).click();
  await page.goto(`${URLS.staff}/programari?zi=${day}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Programări');
  const item = (name: string) => page.getByRole('listitem').filter({ hasText: name });
  await expect(item(`Maria ${tag}`)).toBeVisible();
  await expectAccessible(page);

  await item(`Maria ${tag}`).getByRole('button', { name: 'A venit' }).click();
  await expect(item(`Maria ${tag}`).getByText('A venit', { exact: true })).toBeVisible();
  await item(`Maria ${tag}`).getByRole('button', { name: 'Finalizat' }).click();
  await expect(item(`Maria ${tag}`).getByText('Finalizată')).toBeVisible();

  await item(`Ion ${tag}`).getByRole('button', { name: 'Aprobă' }).click();
  await expect(item(`Ion ${tag}`).getByText('Confirmată')).toBeVisible();
  await latestMail(request, emails[1]!, 'Programarea');

  await item(`Elena ${tag}`).getByRole('button', { name: 'Anulează' }).click();
  await item(`Elena ${tag}`)
    .getByLabel('Mesaj pentru cetățean (motivul anulării)')
    .fill('Ghișeul este închis pentru inventar.');
  await expectAccessible(page);
  await item(`Elena ${tag}`).getByRole('button', { name: 'Anulează și trimite emailul' }).click();
  await expect(item(`Elena ${tag}`).getByText('Anulată de primărie')).toBeVisible();
  const mail = await latestMail(request, emails[2]!, 'anulată');
  expect(mail.text).toContain('Ghișeul este închis pentru inventar.');

  // Blocarea unui interval.
  await page.getByRole('button', { name: 'Blochează un interval sau o zi' }).click();
  await page.getByLabel('De la').fill('07:00');
  await page.getByLabel('Până la').fill('07:30');
  await page.getByLabel('Motiv (intern, opțional)').fill('Ședință E2E');
  await page.getByRole('button', { name: 'Blochează', exact: true }).click();
  await expect(page.getByText(/Ședință E2E/)).toBeVisible();

  // Lista zilei de tipărit: doar cine mai vine (fără anulate), cu telefonul; la tipar fără meniu.
  await page.getByRole('link', { name: 'Tipărește lista zilei' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Programările din /);
  await expect(page.getByRole('row').filter({ hasText: `Maria ${tag}` })).toContainText('✓');
  await expect(page.getByRole('row').filter({ hasText: `Ion ${tag}` })).toContainText(
    '0722 000 000',
  );
  await expect(page.getByRole('row').filter({ hasText: `Elena ${tag}` })).toHaveCount(0);
  await expectAccessible(page);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.sidebar')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Tipărește' })).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await page.getByRole('link', { name: 'Înapoi la programări' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Programări');

  await page.getByRole('link', { name: 'Săptămână' }).click();
  await expect(page).toHaveURL(/vedere=saptamana/);
  await expect(page.getByRole('heading', { level: 2, name: /^Săptămâna/ })).toBeAttached();
  await expect(page.getByText(`Ion ${tag}`)).toBeVisible();
  await expectAccessible(page);

  // Statisticile: pe zile și pe servicii (operatorul vede doar serviciul departamentului lui).
  await page.getByRole('link', { name: 'Statistici' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Statistici programări');
  await page.getByRole('link', { name: 'Următoarele 14 zile' }).click();
  await expect(page).toHaveURL(/de_la=/);
  const row = page.getByRole('row').filter({ hasText: `Registratură ${tag}` });
  await expect(row).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Stare civilă' })).toHaveCount(0);
  await expectAccessible(page);
});
