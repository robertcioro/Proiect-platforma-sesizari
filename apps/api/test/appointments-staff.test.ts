import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { and, eq, sql } from 'drizzle-orm';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, localToUtc, toLocal } from '../src/appointments/slots.js';
import type { AppConfig } from '../src/config.js';
import { createUser, DEMO, loginFully, ownerDb, sentMail, startApp } from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;
let admin: Agent;
let operator: Agent;
let noDeptOperator: Agent;
let fieldWorker: Agent;
let otherAdmin: Agent;

const A = DEMO.north;
const B = DEMO.south;
let otherDept: string;
let deskA: string;
let deskB: string;
let svcA: string;
let svcApproval: string;
let svcB: string;
const day = addDays(toLocal(new Date()).day, 5);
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

/** O programare pusă direct în bază (date fictive), la ora dată din ziua de test. */
async function seed(
  serviceId: string,
  deskId: string,
  minute: number,
  status: (typeof schema.appointments.$inferInsert)['status'] = 'confirmed',
  onDay = day,
) {
  const startsAt = localToUtc(onDay, minute)!;
  const [row] = await db
    .insert(schema.appointments)
    .values({
      institutionId: A.institutionId,
      code: `P-TEST-${Date.now()}-${n++}`,
      serviceId,
      deskId,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 30 * 60_000),
      status,
      name: 'Ion Test',
      email: `cetatean-${Date.now()}-${n}@example.test`,
      phone: '0722000000',
    })
    .returning();
  return row!;
}

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  await setAppointments(A.institutionId, true);
  const [dept] = await db
    .insert(schema.departments)
    .values({ institutionId: A.institutionId, name: `Stare civilă ${Date.now()}` })
    .returning();
  otherDept = dept!.id;
  admin = await loginFully(server, await createUser(db, config, { role: 'admin', withTotp: true }));
  operator = await loginFully(
    server,
    await createUser(db, config, { withTotp: true, departmentId: A.departmentId }),
  );
  noDeptOperator = await loginFully(server, await createUser(db, config, { withTotp: true }));
  fieldWorker = await loginFully(
    server,
    await createUser(db, config, { role: 'field_worker', withTotp: true }),
  );
  otherAdmin = await loginFully(
    server,
    await createUser(db, config, { role: 'admin', institution: B, withTotp: true }),
  );

  const desk = async (name: string) => {
    const d = (
      await admin
        .post('/admin/appointments/desks')
        .send({ name: `${name} ${Date.now()}` })
        .expect(201)
    ).body;
    await admin
      .put(`/admin/appointments/desks/${d.id}/hours`)
      .send({
        intervals: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          startMinute: 8 * 60,
          endMinute: 18 * 60,
        })),
      })
      .expect(200);
    return d.id as string;
  };
  deskA = await desk('Ghișeul A');
  deskB = await desk('Ghișeul B');
  const service = async (
    name: string,
    departmentId: string,
    deskId: string,
    requiresApproval = false,
  ) =>
    (
      await admin
        .post('/admin/appointments/services')
        .send({ name, durationMinutes: 30, departmentId, deskIds: [deskId], requiresApproval })
        .expect(201)
    ).body.id as string;
  svcA = await service(`Urbanism ${Date.now()}`, A.departmentId, deskA);
  svcApproval = await service(`Audiență ${Date.now()}`, A.departmentId, deskA, true);
  svcB = await service(`Stare civilă ${Date.now()}`, otherDept, deskB);
});

afterAll(async () => {
  await setAppointments(A.institutionId, false);
  await app.close();
  await closeDb();
});

const list = (agent: Agent, extra = '') =>
  agent.get(`/staff/appointments?from=${day}&days=1${extra}`).expect(200);

describe('programările pentru personal', () => {
  it('echipa de teren nu are acces; funcția oprită = 404', async () => {
    await fieldWorker.get('/staff/appointments').expect(403);
    await otherAdmin.get('/staff/appointments').expect(404);
  });

  it('operatorul vede doar serviciile departamentului lui; adminul vede tot', async () => {
    const mine = await seed(svcA, deskA, 9 * 60);
    const theirs = await seed(svcB, deskB, 9 * 60);

    const all = (await list(admin)).body;
    expect(all.scope).toBe('all');
    const allIds = all.appointments.map((a: { id: string }) => a.id);
    expect(allIds).toEqual(expect.arrayContaining([mine.id, theirs.id]));

    const own = (await list(operator)).body;
    expect(own.scope).toBe('department');
    const ownIds = own.appointments.map((a: { id: string }) => a.id);
    expect(ownIds).toContain(mine.id);
    expect(ownIds).not.toContain(theirs.id);
    expect(own.services.map((s: { id: string }) => s.id)).not.toContain(svcB);
    expect(own.appointments.find((a: { id: string }) => a.id === mine.id)).toMatchObject({
      name: 'Ion Test',
      phone: '0722000000',
    });

    const none = (await list(noDeptOperator)).body;
    expect(none).toMatchObject({ scope: 'none', appointments: [], services: [] });

    // Acțiune pe programarea altui departament: pentru el nu există.
    await operator.post(`/staff/appointments/${theirs.id}/check-in`).expect(404);
    await noDeptOperator.post(`/staff/appointments/${mine.id}/check-in`).expect(404);

    // Filtre pe ghișeu și serviciu.
    const byDesk = (await list(admin, `&deskId=${deskB}`)).body;
    expect(byDesk.appointments.every((a: { deskId: string }) => a.deskId === deskB)).toBe(true);
    const byService = (await list(admin, `&serviceId=${svcA}`)).body;
    expect(byService.appointments.every((a: { serviceId: string }) => a.serviceId === svcA)).toBe(
      true,
    );
  });

  it('a venit → finalizat; nu s-a prezentat doar după oră; totul în jurnal, cu autorul', async () => {
    const a = await seed(svcA, deskA, 10 * 60);
    const early = await operator.post(`/staff/appointments/${a.id}/no-show`).expect(409);
    expect(early.body.code).toBe('invalid_transition');
    const checked = (await operator.post(`/staff/appointments/${a.id}/check-in`).expect(200)).body;
    expect(checked.checkedInAt).toBeTruthy();
    await operator.post(`/staff/appointments/${a.id}/check-in`).expect(409);
    const done = (await operator.post(`/staff/appointments/${a.id}/complete`).expect(200)).body;
    expect(done.status).toBe('completed');

    const past = await seed(
      svcA,
      deskA,
      10 * 60,
      'confirmed',
      addDays(toLocal(new Date()).day, -1),
    );
    const noShow = (await operator.post(`/staff/appointments/${past.id}/no-show`).expect(200)).body;
    expect(noShow.status).toBe('no_show');

    const audit = await db
      .select({ action: schema.auditLog.action, actor: schema.auditLog.actorUserId })
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.entityType, 'appointment'), eq(schema.auditLog.entityId, a.id)),
      );
    expect(audit.map((r) => r.action)).toEqual(
      expect.arrayContaining(['appointment.check-in', 'appointment.complete']),
    );
    expect(audit.every((r) => r.actor)).toBe(true);
  });

  it('aprobă (email cu calendar) și respinge (cu motiv obligatoriu, trimis cetățeanului)', async () => {
    const a = await seed(svcApproval, deskA, 11 * 60, 'awaiting_approval');
    await admin.post(`/staff/appointments/${a.id}/complete`).expect(409);
    const approved = (await admin.post(`/staff/appointments/${a.id}/approve`).expect(200)).body;
    expect(approved.status).toBe('confirmed');
    expect(sentMail(app).lastTo(a.email!)!.attachments?.[0]?.content).toContain('BEGIN:VCALENDAR');

    const b = await seed(svcApproval, deskA, 11 * 60 + 30, 'awaiting_approval');
    await admin.post(`/staff/appointments/${b.id}/reject`).send({}).expect(400);
    const rejected = (
      await admin
        .post(`/staff/appointments/${b.id}/reject`)
        .send({ message: 'Primarul este plecat în acea zi.' })
        .expect(200)
    ).body;
    expect(rejected).toMatchObject({
      status: 'cancelled_by_staff',
      staffMessage: 'Primarul este plecat în acea zi.',
    });
    const mail = sentMail(app).lastTo(b.email!)!;
    expect(mail.text).toContain('Primarul este plecat în acea zi.');
    expect(mail.attachments).toBeUndefined();
  });

  it('anulează și mută: cu mesaj și email; ora veche se eliberează', async () => {
    const a = await seed(svcA, deskA, 12 * 60);
    const cancelled = (
      await operator
        .post(`/staff/appointments/${a.id}/cancel`)
        .send({ message: 'Ghișeul e închis pentru inventar.' })
        .expect(200)
    ).body;
    expect(cancelled.status).toBe('cancelled_by_staff');
    expect(sentMail(app).lastTo(a.email!)!.text).toContain('Ghișeul e închis pentru inventar.');
    await operator
      .post(`/staff/appointments/${a.id}/cancel`)
      .send({ message: 'Din nou' })
      .expect(409);

    const b = await seed(svcA, deskA, 13 * 60);
    const slots = (
      await operator
        .get(`/staff/appointments/services/${svcA}/slots?from=${day}&days=1`)
        .expect(200)
    ).body[0].slots.map((s: { startsAt: string }) => s.startsAt);
    const target = localToUtc(day, 15 * 60)!.toISOString();
    expect(slots).toContain(target);
    expect(slots).not.toContain(b.startsAt.toISOString());
    const moved = (
      await operator
        .post(`/staff/appointments/${b.id}/reschedule`)
        .send({ startsAt: target, message: 'Am mutat după-amiază.' })
        .expect(200)
    ).body;
    expect(new Date(moved.startsAt).toISOString()).toBe(target);
    const mail = sentMail(app).lastTo(b.email!)!;
    expect(mail.subject).toContain('mutată');
    expect(mail.text).toContain('Am mutat după-amiază.');
    const after = (
      await operator
        .get(`/staff/appointments/services/${svcA}/slots?from=${day}&days=1`)
        .expect(200)
    ).body[0].slots.map((s: { startsAt: string }) => s.startsAt);
    expect(after).toContain(b.startsAt.toISOString());
    // O oră ocupată sau inexistentă: refuzat.
    const bad = await operator
      .post(`/staff/appointments/${b.id}/reschedule`)
      .send({ startsAt: localToUtc(day, 15 * 60 + 7)!.toISOString() });
    expect(bad.body.code).toBe('slot_taken');
  });

  it('programare făcută de funcționar: confirmată direct; cu email primește calendarul, fără email doar telefonul', async () => {
    const at = (minute: number) => localToUtc(day, minute)!.toISOString();
    const to = `telefon-${Date.now()}@example.test`;
    // Cu email, la un serviciu cu aprobare: primăria a decis deja, deci e confirmată.
    const withEmail = (
      await operator
        .post('/staff/appointments')
        .send({
          serviceId: svcApproval,
          startsAt: at(8 * 60),
          name: '  Maria Telefon ',
          email: to.toUpperCase(),
          note: '',
        })
        .expect(201)
    ).body;
    expect(withEmail).toMatchObject({ status: 'confirmed', deskId: deskA });
    expect(withEmail.code).toMatch(/^P-\d{4}-\d{6}$/);
    const mail = sentMail(app).lastTo(to)!;
    expect(mail.subject).toContain(withEmail.code);
    expect(mail.attachments?.[0]?.filename).toMatch(/\.ics$/);

    // Fără email: doar numele și telefonul; niciun mesaj trimis.
    const before = sentMail(app).sent.length;
    const phoneOnly = (
      await operator
        .post('/staff/appointments')
        .send({
          serviceId: svcA,
          startsAt: at(8 * 60 + 30),
          name: 'Ion Bătrânu',
          phone: '0256 111 222',
        })
        .expect(201)
    ).body;
    expect(sentMail(app).sent.length).toBe(before);
    const row = (await list(operator)).body.appointments.find(
      (a: { id: string }) => a.id === phoneOnly.id,
    );
    expect(row).toMatchObject({
      name: 'Ion Bătrânu',
      phone: '0256 111 222',
      email: null,
      note: null,
    });

    // Ora e ocupată acum (pe singurul ghișeu): a doua programare e refuzată.
    const taken = await operator
      .post('/staff/appointments')
      .send({ serviceId: svcA, startsAt: at(8 * 60 + 30), name: 'Altcineva', phone: '0700' });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('slot_taken');

    // Fără telefon și fără email; email greșit; ora care nu e în program.
    await operator
      .post('/staff/appointments')
      .send({ serviceId: svcA, startsAt: at(14 * 60), name: 'Fără contact' })
      .expect(400);
    await operator
      .post('/staff/appointments')
      .send({ serviceId: svcA, startsAt: at(14 * 60), name: 'X Y', email: 'nu-e-email' })
      .expect(400);
    expect(
      (
        await operator
          .post('/staff/appointments')
          .send({ serviceId: svcA, startsAt: at(14 * 60 + 7), name: 'X Y', phone: '0700' })
      ).body.code,
    ).toBe('slot_taken');

    // Serviciul altui departament (operatorul) sau al altei primării: „nu există”.
    await operator
      .post('/staff/appointments')
      .send({ serviceId: svcB, startsAt: at(14 * 60), name: 'X Y', phone: '0700' })
      .expect(404);
    await noDeptOperator
      .post('/staff/appointments')
      .send({ serviceId: svcA, startsAt: at(14 * 60), name: 'X Y', phone: '0700' })
      .expect(404);
    await fieldWorker
      .post('/staff/appointments')
      .send({ serviceId: svcA, startsAt: at(14 * 60), name: 'X Y', phone: '0700' })
      .expect(403);

    const [audit] = await db
      .select({ actor: schema.auditLog.actorUserId, metadata: schema.auditLog.metadata })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.institutionId, A.institutionId),
          eq(schema.auditLog.action, 'appointment.booked_by_staff'),
          eq(schema.auditLog.entityId, phoneOnly.id),
        ),
      );
    expect(audit!.actor).toBeTruthy();
    expect(audit!.metadata).toMatchObject({ code: phoneOnly.code, withEmail: false });
  });

  it('interval blocat: ora dispare din cele libere; operatorul doar pe ghișeele lui', async () => {
    const a = await seed(svcA, deskA, 16 * 60);
    const block = (
      await operator
        .post('/staff/appointments/blocks')
        .send({ deskId: deskA, day, startMinute: 16 * 60, endMinute: 17 * 60, reason: 'Ședință' })
        .expect(201)
    ).body;
    expect(block.overlapping).toBe(1);
    const free = (
      await operator
        .get(`/staff/appointments/services/${svcA}/slots?from=${day}&days=1`)
        .expect(200)
    ).body[0].slots.map((s: { startsAt: string }) => s.startsAt);
    expect(free).not.toContain(localToUtc(day, 16 * 60 + 30)!.toISOString());
    // Programarea existentă rămâne (personalul decide).
    const listed = (await list(operator)).body;
    expect(listed.appointments.map((x: { id: string }) => x.id)).toContain(a.id);
    expect(listed.blocks.map((x: { id: string }) => x.id)).toContain(block.id);

    await operator
      .post('/staff/appointments/blocks')
      .send({ deskId: deskB, day, startMinute: 0, endMinute: 1440 })
      .expect(404);
    // Ziua întreagă, de către admin.
    const whole = (
      await admin
        .post('/staff/appointments/blocks')
        .send({ deskId: deskB, day, startMinute: 0, endMinute: 1440, reason: 'Concediu' })
        .expect(201)
    ).body;
    await operator.delete(`/staff/appointments/blocks/${whole.id}`).expect(404);
    await admin.delete(`/staff/appointments/blocks/${whole.id}`).expect(204);
    await operator.delete(`/staff/appointments/blocks/${block.id}`).expect(204);
    const actions = (
      await db
        .select({ action: schema.auditLog.action })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.entityId, block.id))
        .orderBy(schema.auditLog.id)
    ).map((r) => r.action);
    expect(actions).toEqual(['appointment_block.created', 'appointment_block.deleted']);
  });

  it('statistici: pe zi și pe serviciu, rata de neprezentare, prima oră liberă; operatorul doar ale lui', async () => {
    const r = addDays(day, 1);
    await seed(svcA, deskA, 9 * 60, 'completed', r);
    await seed(svcA, deskA, 9 * 60 + 30, 'completed', r);
    await seed(svcA, deskA, 10 * 60, 'no_show', r);
    await seed(svcA, deskA, 10 * 60 + 30, 'cancelled_by_citizen', r);
    await seed(svcA, deskA, 11 * 60, 'confirmed', r);
    await seed(svcB, deskB, 9 * 60, 'completed', r);

    const all = (await admin.get(`/staff/appointments/report?from=${r}&to=${r}`).expect(200)).body;
    const a = all.services.find((x: { id: string }) => x.id === svcA);
    expect(a).toMatchObject({
      total: 5,
      completed: 2,
      noShow: 1,
      cancelledByCitizen: 1,
      upcoming: 1,
      noShowRate: 33.3,
    });
    expect(a.firstFreeAt).toBeTruthy();
    expect(a.waitDays).toBeGreaterThanOrEqual(0);
    expect(all.days).toEqual([{ day: r, count: 5 }]);
    expect(all.services.map((x: { id: string }) => x.id)).toContain(svcB);
    expect(all.totals.total).toBeGreaterThanOrEqual(6);

    const own = (await operator.get(`/staff/appointments/report?from=${r}&to=${r}`).expect(200))
      .body;
    expect(own.services.map((x: { id: string }) => x.id)).not.toContain(svcB);
    expect(own.totals.completed).toBe(2);
    const none = (await noDeptOperator.get('/staff/appointments/report').expect(200)).body;
    expect(none).toMatchObject({ scope: 'none', services: [] });
    expect(none.days).toHaveLength(30);

    await admin.get(`/staff/appointments/report?from=${r}&to=${addDays(r, -1)}`).expect(400);
    await admin.get(`/staff/appointments/report?from=2025-01-01&to=2026-06-01`).expect(400);
    await fieldWorker.get('/staff/appointments/report').expect(403);
  });
});
