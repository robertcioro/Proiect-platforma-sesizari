import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppointmentJobsService } from '../src/appointments/appointment-jobs.service.js';
import { DEMO, ownerDb, sentMail, startApp } from './helpers.js';

let app: INestApplication;
let db: Db;
let closeDb: () => Promise<void>;
let jobs: AppointmentJobsService;
let serviceId: string;

const A = DEMO.north;
const HOUR = 3_600_000;
let n = 0;

async function setAppointments(institutionId: string, on: boolean) {
  await db
    .update(schema.institutions)
    // Testele folosesc zile socotite de azi: fără sărbători, ca să nu depindă de data rulării.
    .set({
      features: sql`features || ${JSON.stringify({ appointments: on })}::jsonb`,
      settings: sql`jsonb_set(settings, '{appointments}', coalesce(settings->'appointments', '{}'::jsonb) || '{"holidaysClosed": false}'::jsonb)`,
    })
    .where(eq(schema.institutions.id, institutionId));
}

/** O programare (date fictive) care începe peste `inHours` ore, confirmată acum `confirmedAgo` ore. */
async function seed(
  inHours: number,
  over: Partial<typeof schema.appointments.$inferInsert> = {},
  confirmedAgo = 72,
) {
  const startsAt = new Date(Date.now() + inHours * HOUR);
  const confirmedAt = new Date(Date.now() - confirmedAgo * HOUR);
  // Fiecare programare de test pe ghișeul ei (altfel s-ar suprapune: regula din bază le refuză).
  const [desk] = await db
    .insert(schema.appointmentDesks)
    .values({ institutionId: A.institutionId, name: `Ghișeul reamintiri ${Date.now()}-${n}` })
    .returning();
  const [row] = await db
    .insert(schema.appointments)
    .values({
      institutionId: A.institutionId,
      code: `P-REM-${Date.now()}-${n++}`,
      serviceId,
      deskId: desk!.id,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 30 * 60_000),
      status: 'confirmed',
      confirmedAt,
      updatedAt: confirmedAt,
      name: 'Ana Test',
      email: `reamintire-${Date.now()}-${n}@example.test`,
      ...over,
    })
    .returning();
  return row!;
}

const mails = (to: string) => sentMail(app).sent.filter((m) => m.to === to);

beforeAll(async () => {
  ({ app } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  jobs = app.get(AppointmentJobsService);
  await setAppointments(A.institutionId, true);
  const [service] = await db
    .insert(schema.appointmentServices)
    .values({
      institutionId: A.institutionId,
      name: `Serviciu reamintiri ${Date.now()}`,
      durationMinutes: 30,
      bring: ['Actul de identitate'],
      departmentId: A.departmentId,
    })
    .returning();
  serviceId = service!.id;
});

afterAll(async () => {
  await setAppointments(A.institutionId, false);
  await app.close();
  await closeDb();
});

describe('reamintirile programărilor', () => {
  it('cu 24 de ore înainte: pleacă o singură dată, cu ce trebuie adus și linkul de mutare', async () => {
    const a = await seed(20);
    await jobs.run(A.institutionId);
    await jobs.run(A.institutionId);
    const sent = mails(a.email!);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toContain('Reamintire');
    expect(sent[0]!.text).toContain('Actul de identitate');
    expect(sent[0]!.text).toMatch(/\/programarea-mea\/[A-Za-z0-9_-]+/);
    const [row] = await db
      .select()
      .from(schema.appointments)
      .where(eq(schema.appointments.id, a.id));
    expect(row!.reminder24SentAt).toBeTruthy();
    expect(row!.reminder2SentAt).toBeNull();
  });

  it('cu 2 ore înainte: doar reamintirea scurtă (cea de 24 de ore a trecut)', async () => {
    const a = await seed(1.5);
    await jobs.run(A.institutionId);
    const sent = mails(a.email!);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.html).toContain('În curând');
  });

  it('confirmată chiar acum, în fereastră: fără reamintire (tocmai a primit confirmarea)', async () => {
    const a = await seed(20, {}, 0.5);
    await jobs.run(A.institutionId);
    expect(mails(a.email!)).toHaveLength(0);
  });

  it('anulate, neconfirmate, cu datele șterse sau funcția oprită: fără reamintiri', async () => {
    const cancelled = await seed(1, { status: 'cancelled_by_citizen' });
    const awaiting = await seed(1.2, { status: 'awaiting_approval' });
    const removed = await seed(19, {
      personalDataRemovedAt: new Date(),
      email: 'sters@example.test',
    });
    await jobs.run(A.institutionId);
    expect(mails(cancelled.email!)).toHaveLength(0);
    expect(mails(awaiting.email!)).toHaveLength(0);
    expect(mails(removed.email!)).toHaveLength(0);

    await setAppointments(A.institutionId, false);
    const off = await seed(18);
    expect(await jobs.run(A.institutionId)).toMatchObject({ expired: 0, reminders: 0 });
    expect(mails(off.email!)).toHaveLength(0);
    await setAppointments(A.institutionId, true);
  });

  it('după o mutare, reamintirile pleacă din nou pentru noua oră', async () => {
    const a = await seed(21);
    await jobs.run(A.institutionId);
    expect(mails(a.email!)).toHaveLength(1);
    // Mutată (de cetățean sau de personal) cu 6 ore mai târziu: reamintirile se resetează.
    const movedAt = new Date(Date.now() - HOUR);
    await db
      .update(schema.appointments)
      .set({
        startsAt: new Date(a.startsAt.getTime() + 6 * HOUR),
        endsAt: new Date(a.endsAt.getTime() + 6 * HOUR),
        reminder24SentAt: null,
        updatedAt: movedAt,
      })
      .where(eq(schema.appointments.id, a.id));
    await jobs.run(A.institutionId, new Date(Date.now() + 7 * HOUR));
    expect(mails(a.email!)).toHaveLength(2);
  });

  it('rezervările neconfirmate la timp devin „expirate”', async () => {
    const pending = await seed(40, {
      status: 'pending_confirm',
      confirmedAt: null,
      holdExpiresAt: new Date(Date.now() - 60_000),
    });
    const result = await jobs.run(A.institutionId);
    expect(result.expired).toBeGreaterThanOrEqual(1);
    const [row] = await db
      .select({ status: schema.appointments.status })
      .from(schema.appointments)
      .where(eq(schema.appointments.id, pending.id));
    expect(row!.status).toBe('expired');
  });
});
