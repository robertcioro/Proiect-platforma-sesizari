import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { and, eq, sql } from 'drizzle-orm';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppointmentJobsService } from '../src/appointments/appointment-jobs.service.js';
import type { AppConfig } from '../src/config.js';
import { createUser, DEMO, loginFully, ownerDb, startApp } from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;
let admin: Agent;
let operator: Agent;
let jobs: AppointmentJobsService;
let serviceId: string;

const A = DEMO.north;
const DAY = 86_400_000;
let n = 0;

async function setAppointments(on: boolean) {
  await db
    .update(schema.institutions)
    // Testele folosesc zile socotite de azi: fără sărbători, ca să nu depindă de data rulării.
    .set({
      features: sql`features || ${JSON.stringify({ appointments: on })}::jsonb`,
      settings: sql`jsonb_set(settings, '{appointments}', coalesce(settings->'appointments', '{}'::jsonb) || '{"holidaysClosed": false}'::jsonb)`,
    })
    .where(eq(schema.institutions.id, A.institutionId));
}

/** O programare (date fictive) la `daysFromNow` zile (negativ = în trecut), pe ghișeul ei. */
async function seed(
  daysFromNow: number,
  email = `programare-${Date.now()}-${n}@example.test`,
  status: 'confirmed' | 'completed' = 'confirmed',
) {
  const [desk] = await db
    .insert(schema.appointmentDesks)
    .values({ institutionId: A.institutionId, name: `Ghișeul date ${Date.now()}-${n}` })
    .returning();
  const startsAt = new Date(Date.now() + daysFromNow * DAY);
  const [row] = await db
    .insert(schema.appointments)
    .values({
      institutionId: A.institutionId,
      code: `P-DATE-${Date.now()}-${n++}`,
      serviceId,
      deskId: desk!.id,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 30 * 60_000),
      status,
      name: 'Maria Test',
      email,
      phone: '0722000000',
      note: 'Vin cu fiica mea.',
      staffMessage: 'Vă rugăm să veniți cu 5 minute mai devreme.',
    })
    .returning();
  return row!;
}

const get = async (id: string) =>
  (await db.select().from(schema.appointments).where(eq(schema.appointments.id, id)))[0]!;

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  jobs = app.get(AppointmentJobsService);
  await setAppointments(true);
  admin = await loginFully(server, await createUser(db, config, { role: 'admin', withTotp: true }));
  operator = await loginFully(server, await createUser(db, config, { withTotp: true }));
  const [service] = await db
    .insert(schema.appointmentServices)
    .values({
      institutionId: A.institutionId,
      name: `Serviciu date ${Date.now()}`,
      durationMinutes: 30,
      departmentId: A.departmentId,
    })
    .returning();
  serviceId = service!.id;
});

afterAll(async () => {
  await admin.put('/admin/appointments/retention').send({ retentionDays: 90 });
  await setAppointments(false);
  await app.close();
  await closeDb();
});

describe('datele personale din programări', () => {
  it('perioada de păstrare: setată de admin (30–365 de zile, implicit 90), în jurnal', async () => {
    expect((await admin.get('/admin/appointments/setup').expect(200)).body.retentionDays).toBe(90);
    await operator.put('/admin/appointments/retention').send({ retentionDays: 60 }).expect(403);
    for (const bad of [10, 400, 45.5, '60']) {
      await admin.put('/admin/appointments/retention').send({ retentionDays: bad }).expect(400);
    }
    const saved = (
      await admin.put('/admin/appointments/retention').send({ retentionDays: 30 }).expect(200)
    ).body;
    expect(saved).toEqual({ retentionDays: 30 });
    expect((await admin.get('/admin/appointments/setup').expect(200)).body.retentionDays).toBe(30);
    // Textul emailurilor rămâne neatins.
    await admin.put('/admin/appointments/messages').send({ contact: 'Tel. 0256 111 111' });
    expect((await admin.get('/admin/appointments/setup').expect(200)).body.retentionDays).toBe(30);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.institutionId, A.institutionId),
          eq(schema.auditLog.action, 'appointment_retention.updated'),
        ),
      );
    expect(audit).toBeDefined();
  });

  it('după perioada aleasă, datele se șterg automat; programarea rămâne (anonimă)', async () => {
    await admin.put('/admin/appointments/retention').send({ retentionDays: 30 }).expect(200);
    const old = await seed(-31, undefined, 'completed');
    const recent = await seed(-10, undefined, 'completed');
    await jobs.run(A.institutionId);
    expect(await get(old.id)).toMatchObject({
      name: null,
      email: null,
      phone: null,
      note: null,
      staffMessage: null,
      status: 'completed',
      code: old.code,
    });
    expect((await get(old.id)).personalDataRemovedAt).toBeTruthy();
    expect(await get(recent.id)).toMatchObject({ name: 'Maria Test', phone: '0722000000' });

    // Și cu funcția oprită: datele vechi nu rămân uitate.
    await setAppointments(false);
    const older = await seed(-40, undefined, 'completed');
    await jobs.run(A.institutionId);
    expect((await get(older.id)).email).toBeNull();
    await setAppointments(true);
  });

  it('cererea cetățeanului: vede programările, le exportă, apoi le șterge (cele viitoare se anulează)', async () => {
    const email = `cerere-${Date.now()}@example.test`;
    const past = await seed(-3, email, 'completed');
    const future = await seed(5, email.toUpperCase());

    const lookup = (await admin.post('/admin/privacy/lookup').send({ email }).expect(200)).body;
    expect(lookup.appointments.map((a: { code: string }) => a.code).sort()).toEqual(
      [past.code, future.code].sort(),
    );

    const exported = (await admin.post('/admin/privacy/export').send({ email }).expect(200)).body;
    expect(exported.appointments).toHaveLength(2);
    expect(exported.appointments[0]).toMatchObject({
      name: 'Maria Test',
      phone: '0722000000',
      note: 'Vin cu fiica mea.',
    });

    const erased = (await admin.post('/admin/privacy/erase').send({ email }).expect(200)).body;
    expect(erased.appointments).toBe(2);
    expect(await get(past.id)).toMatchObject({ email: null, name: null, status: 'completed' });
    expect(await get(future.id)).toMatchObject({ email: null, status: 'cancelled_by_staff' });
    const again = (await admin.post('/admin/privacy/lookup').send({ email }).expect(200)).body;
    expect(again.appointments).toEqual([]);
  });

  it('linkul din email al unei programări cu datele șterse nu mai arată nimic', async () => {
    const { makeAppointmentToken } = await import('../src/appointments/appointment-link.js');
    const a = await seed(-50, undefined, 'completed');
    await jobs.run(A.institutionId);
    const token = makeAppointmentToken(
      { kind: 'manage', institutionId: A.institutionId, appointmentId: a.id },
      config.appointmentKey,
    );
    const res = await admin
      .get(`/public/institutions/${A.slug}/appointments/manage/${token}`)
      .expect(404);
    expect(res.body.code).toBe('link_invalid');
  });
});
