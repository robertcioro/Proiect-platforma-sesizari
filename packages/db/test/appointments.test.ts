import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/client.ts';
import {
  appointmentDesks,
  appointments,
  appointmentServiceDesks,
  appointmentServices,
  appointmentWaitlist,
  type AppointmentStatus,
} from '../src/schema.ts';
import { DEMO, type DemoInstitution } from '../src/seed.ts';
import { testUrls } from './env.ts';

const A = DEMO.north;
const B = DEMO.south;

let app: Db;
let app2: Db;
let owner: Db;
const closers: Array<() => Promise<void>> = [];

beforeAll(() => {
  const a = createDb(testUrls().app, { max: 1 });
  const a2 = createDb(testUrls().app, { max: 1 });
  const o = createDb(testUrls().owner, { max: 1 });
  app = a.db;
  app2 = a2.db;
  owner = o.db;
  closers.push(a.close, a2.close, o.close);
});

afterAll(async () => {
  await Promise.all(closers.map((c) => c()));
});

async function expectDbError(p: Promise<unknown>, pattern: RegExp) {
  await expect(p).rejects.toSatisfy((e: unknown) => {
    const err = e as { message?: string; cause?: { message?: string; constraint_name?: string } };
    return pattern.test(
      `${err.message ?? ''} ${err.cause?.message ?? ''} ${err.cause?.constraint_name ?? ''}`,
    );
  });
}

/** Un serviciu cu un ghișeu, în instituția dată (ca proprietar, fără RLS). */
async function setup(inst: DemoInstitution) {
  const [service] = await owner
    .insert(appointmentServices)
    .values({
      institutionId: inst.institutionId,
      departmentId: inst.departmentId,
      name: 'Stare civilă – ridicare act',
      durationMinutes: 15,
      bring: ['Actul de identitate'],
    })
    .returning();
  const [desk] = await owner
    .insert(appointmentDesks)
    .values({ institutionId: inst.institutionId, name: 'Ghișeul 1', location: 'Parter' })
    .returning();
  await owner
    .insert(appointmentServiceDesks)
    .values({ institutionId: inst.institutionId, serviceId: service!.id, deskId: desk!.id });
  return { serviceId: service!.id, deskId: desk!.id };
}

let seq = 0;
const at = (iso: string) => new Date(iso);
function booking(
  inst: DemoInstitution,
  s: { serviceId: string; deskId: string },
  start: string,
  end: string,
  status: AppointmentStatus = 'confirmed',
) {
  seq += 1;
  return {
    institutionId: inst.institutionId,
    code: `P-2099-${String(Date.now() + seq).slice(-6)}`,
    serviceId: s.serviceId,
    deskId: s.deskId,
    startsAt: at(start),
    endsAt: at(end),
    status,
    name: 'Ana Test',
    email: 'ana@exemplu.test',
  };
}

describe('programări: izolare între primării', () => {
  it('fiecare primărie își vede doar serviciile, ghișeele și programările ei', async () => {
    const a = await setup(A);
    const b = await setup(B);
    await owner
      .insert(appointments)
      .values(booking(B, b, '2030-01-07T08:00:00Z', '2030-01-07T08:15:00Z'));
    const seen = await withTenant(app, A.institutionId, async (tx) => ({
      services: await tx.select().from(appointmentServices),
      desks: await tx.select().from(appointmentDesks),
      appts: await tx.select().from(appointments),
    }));
    expect(seen.services.every((s) => s.institutionId === A.institutionId)).toBe(true);
    expect(seen.services.map((s) => s.id)).toContain(a.serviceId);
    expect(seen.services.map((s) => s.id)).not.toContain(b.serviceId);
    expect(seen.desks.map((d) => d.id)).not.toContain(b.deskId);
    expect(seen.appts.every((x) => x.institutionId === A.institutionId)).toBe(true);
  });

  it('nu se poate crea o programare în altă primărie, nici cu serviciul altei primării', async () => {
    const b = await setup(B);
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx
          .insert(appointments)
          .values(booking(B, b, '2030-01-08T08:00:00Z', '2030-01-08T08:15:00Z')),
      ),
      /row-level security/,
    );
    const a = await setup(A);
    // Serviciul lui B, cu instituția A: cheia străină compusă refuză.
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx
          .insert(appointments)
          .values(
            booking(
              A,
              { serviceId: b.serviceId, deskId: a.deskId },
              '2030-01-08T09:00:00Z',
              '2030-01-08T09:15:00Z',
            ),
          ),
      ),
      /appointments_service_fk|foreign key/,
    );
  });

  it('aplicația nu poate șterge programări (doar le anulează)', async () => {
    const a = await setup(A);
    const [row] = await owner
      .insert(appointments)
      .values(booking(A, a, '2030-01-09T08:00:00Z', '2030-01-09T08:15:00Z'))
      .returning();
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx.delete(appointments).where(eq(appointments.id, row!.id)),
      ),
      /permission denied/,
    );
  });
});

describe('aceeași oră o singură dată (regula din baza de date)', () => {
  it('pe același ghișeu, o programare care se suprapune e refuzată; una lipită de ea merge', async () => {
    const a = await setup(A);
    await withTenant(app, A.institutionId, (tx) =>
      tx.insert(appointments).values(booking(A, a, '2030-02-04T08:00:00Z', '2030-02-04T08:15:00Z')),
    );
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx
          .insert(appointments)
          .values(booking(A, a, '2030-02-04T08:10:00Z', '2030-02-04T08:25:00Z')),
      ),
      /appointments_no_overlap/,
    );
    // Imediat după (08:15–08:30): merge.
    await withTenant(app, A.institutionId, (tx) =>
      tx.insert(appointments).values(booking(A, a, '2030-02-04T08:15:00Z', '2030-02-04T08:30:00Z')),
    );
  });

  it('ghișee diferite: aceeași oră merge; programările anulate sau expirate nu mai țin ora', async () => {
    const a = await setup(A);
    const other = await setup(A);
    await owner
      .insert(appointments)
      .values([
        booking(A, a, '2030-02-05T08:00:00Z', '2030-02-05T08:15:00Z', 'cancelled_by_citizen'),
        booking(A, a, '2030-02-05T08:00:00Z', '2030-02-05T08:15:00Z', 'expired'),
      ]);
    await withTenant(app, A.institutionId, async (tx) => {
      await tx
        .insert(appointments)
        .values(booking(A, a, '2030-02-05T08:00:00Z', '2030-02-05T08:15:00Z'));
      await tx
        .insert(appointments)
        .values(
          booking(A, other, '2030-02-05T08:00:00Z', '2030-02-05T08:15:00Z', 'pending_confirm'),
        );
    });
  });

  it('două rezervări în aceeași clipă pentru aceeași oră: câștigă una singură', async () => {
    const a = await setup(A);
    const attempt = (db: Db) =>
      withTenant(db, A.institutionId, (tx) =>
        tx
          .insert(appointments)
          .values(booking(A, a, '2030-02-06T08:00:00Z', '2030-02-06T08:15:00Z', 'pending_confirm')),
      );
    const results = await Promise.allSettled([attempt(app), attempt(app2)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });

  it('durata serviciului: doar multipli de 5 minute, între 5 și 240', async () => {
    await expectDbError(
      owner.insert(appointmentServices).values({
        institutionId: A.institutionId,
        departmentId: A.departmentId,
        name: 'Prea lung',
        durationMinutes: 7,
      }),
      /appointment_services_duration/,
    );
  });

  it('lista de așteptare: fiecare primărie o vede doar pe a ei; un email o dată pe serviciu', async () => {
    const a = await setup(A);
    const b = await setup(B);
    const entry = (inst: DemoInstitution, serviceId: string, email: string) => ({
      institutionId: inst.institutionId,
      serviceId,
      email,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    await owner.insert(appointmentWaitlist).values(entry(B, b.serviceId, 'b@exemplu.test'));
    const seen = await withTenant(app, A.institutionId, async (tx) => {
      await tx.insert(appointmentWaitlist).values(entry(A, a.serviceId, 'Ana@Exemplu.test'));
      return tx.select().from(appointmentWaitlist);
    });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((w) => w.institutionId === A.institutionId)).toBe(true);
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx.insert(appointmentWaitlist).values(entry(B, b.serviceId, 'x@exemplu.test')),
      ),
      /row-level security/,
    );
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx.insert(appointmentWaitlist).values(entry(A, b.serviceId, 'y@exemplu.test')),
      ),
      /appointment_waitlist_service_fk|foreign key/,
    );
    await expectDbError(
      withTenant(app, A.institutionId, (tx) =>
        tx.insert(appointmentWaitlist).values(entry(A, a.serviceId, 'ana@exemplu.TEST')),
      ),
      /appointment_waitlist_email_key|duplicate/,
    );
  });
});
