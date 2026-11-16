import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { createUser, DEMO, loginFully, ownerDb, startApp } from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;
let admin: Agent;
let operator: Agent;
let otherAdmin: Agent;

const A = DEMO.north;
const B = DEMO.south;

async function setAppointments(institutionId: string, on: boolean) {
  await db
    .update(schema.institutions)
    .set({ features: sql`features || ${JSON.stringify({ appointments: on })}::jsonb` })
    .where(eq(schema.institutions.id, institutionId));
}

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  admin = await loginFully(server, await createUser(db, config, { role: 'admin', withTotp: true }));
  operator = await loginFully(
    server,
    await createUser(db, config, { role: 'operator', withTotp: true }),
  );
  otherAdmin = await loginFully(
    server,
    await createUser(db, config, { role: 'admin', institution: B, withTotp: true }),
  );
});

afterAll(async () => {
  await setAppointments(A.institutionId, false);
  await setAppointments(B.institutionId, false);
  await app.close();
  await closeDb();
});

const hm = (h: number, m = 0) => h * 60 + m;

describe('setările programărilor', () => {
  it('funcția oprită (implicit): rutele nu există (404)', async () => {
    await setAppointments(A.institutionId, false);
    const res = await admin.get('/admin/appointments/setup');
    expect(res.status).toBe(404);
  });

  it('doar adminul; operatorul primește 403', async () => {
    await setAppointments(A.institutionId, true);
    await operator.get('/admin/appointments/setup').expect(403);
    await admin.get('/admin/appointments/setup').expect(200);
  });

  it('ghișeu, program, serviciu, excepție: orele libere ies corect; totul în jurnal', async () => {
    await setAppointments(A.institutionId, true);
    const desk = (
      await admin
        .post('/admin/appointments/desks')
        .send({ name: 'Ghișeul 1', location: 'Parter' })
        .expect(201)
    ).body;
    // Luni–vineri 08:30–12:00 și 13:00–15:30.
    const intervals = [1, 2, 3, 4, 5].flatMap((weekday) => [
      { weekday, startMinute: hm(8, 30), endMinute: hm(12) },
      { weekday, startMinute: hm(13), endMinute: hm(15, 30) },
    ]);
    await admin.put(`/admin/appointments/desks/${desk.id}/hours`).send({ intervals }).expect(200);
    const service = (
      await admin
        .post('/admin/appointments/services')
        .send({
          name: 'Stare civilă – ridicare act',
          durationMinutes: 30,
          bring: ['Actul de identitate'],
          departmentId: A.departmentId,
          deskIds: [desk.id],
        })
        .expect(201)
    ).body;

    // Luni 4 martie 2030: 7 ore dimineața + 5 după-amiaza.
    const week = (
      await admin
        .get(`/admin/appointments/services/${service.id}/slots?from=2030-03-04&days=7`)
        .expect(200)
    ).body as Array<{ day: string; slots: Array<{ startsAt: string; free: number }> }>;
    expect(week).toHaveLength(7);
    expect(week[0]!.slots).toHaveLength(12);
    expect(week[0]!.slots[0]!.startsAt).toBe('2030-03-04T06:30:00.000Z');
    expect(week[5]!.slots).toHaveLength(0); // sâmbătă

    // Excepție: marți închis (sărbătoare).
    const ex = (
      await admin
        .post('/admin/appointments/exceptions')
        .send({ day: '2030-03-05', kind: 'closed', note: 'Sărbătoare' })
        .expect(201)
    ).body;
    const after = (
      await admin
        .get(`/admin/appointments/services/${service.id}/slots?from=2030-03-05&days=1`)
        .expect(200)
    ).body;
    expect(after[0].slots).toHaveLength(0);
    await admin.delete(`/admin/appointments/exceptions/${ex.id}`).expect(204);

    // Modificarea numelui nu schimbă ghișeele.
    await admin
      .patch(`/admin/appointments/services/${service.id}`)
      .send({ name: 'Stare civilă' })
      .expect(200);
    const setup = (await admin.get('/admin/appointments/setup').expect(200)).body;
    const saved = setup.services.find((s: { id: string }) => s.id === service.id);
    expect(saved).toMatchObject({ name: 'Stare civilă', deskIds: [desk.id], durationMinutes: 30 });
    expect(setup.hours.filter((h: { deskId: string }) => h.deskId === desk.id)).toHaveLength(10);

    const actions = (
      await db
        .select({ action: schema.auditLog.action })
        .from(schema.auditLog)
        .where(
          and(
            eq(schema.auditLog.institutionId, A.institutionId),
            eq(schema.auditLog.entityType, 'appointment_config'),
          ),
        )
    ).map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'appointment_desk.created',
        'appointment_desk.hours_set',
        'appointment_service.created',
        'appointment_exception.created',
        'appointment_exception.deleted',
        'appointment_service.updated',
      ]),
    );
  });

  it('refuzuri: intervale suprapuse, durată greșită, departamentul sau ghișeul altei primării', async () => {
    await setAppointments(A.institutionId, true);
    await setAppointments(B.institutionId, true);
    const desk = (
      await admin.post('/admin/appointments/desks').send({ name: 'Ghișeul 9' }).expect(201)
    ).body;
    const overlap = await admin.put(`/admin/appointments/desks/${desk.id}/hours`).send({
      intervals: [
        { weekday: 1, startMinute: hm(8), endMinute: hm(12) },
        { weekday: 1, startMinute: hm(11), endMinute: hm(14) },
      ],
    });
    expect(overlap.status).toBe(400);
    expect(overlap.body.code).toBe('overlapping_hours');
    await admin
      .post('/admin/appointments/services')
      .send({ name: 'Ciudat', durationMinutes: 7, departmentId: A.departmentId })
      .expect(400);
    const foreignDept = await admin
      .post('/admin/appointments/services')
      .send({ name: 'Alt departament', durationMinutes: 15, departmentId: B.departmentId });
    expect(foreignDept.body.code).toBe('invalid_department');
    const foreignDesk = (
      await otherAdmin.post('/admin/appointments/desks').send({ name: 'Ghișeul B' }).expect(201)
    ).body;
    const res = await admin.post('/admin/appointments/services').send({
      name: 'Cu ghișeul altora',
      durationMinutes: 15,
      departmentId: A.departmentId,
      deskIds: [foreignDesk.id],
    });
    expect(res.body.code).toBe('invalid_desk');
    // Alt admin nu poate modifica ghișeul primăriei A (pentru el nu există).
    await otherAdmin
      .patch(`/admin/appointments/desks/${desk.id}`)
      .send({ name: 'Furat' })
      .expect(404);
  });

  it('sărbătorile legale: închise implicit; adminul poate opri regula sau deschide o zi', async () => {
    await setAppointments(A.institutionId, true);
    // Setarea neatinsă (alte teste o opresc în aceeași bază): implicit, închis în sărbători.
    await db
      .update(schema.institutions)
      .set({ settings: sql`settings #- '{appointments,holidaysClosed}'` })
      .where(inArray(schema.institutions.id, [A.institutionId, B.institutionId]));
    const desk = (
      await admin.post('/admin/appointments/desks').send({ name: 'Ghișeul sărbători' }).expect(201)
    ).body;
    // Joi 24 ianuarie 2030 (Ziua Unirii) și vineri 25, 09:00–10:00.
    const intervals = [4, 5].map((weekday) => ({ weekday, startMinute: hm(9), endMinute: hm(10) }));
    await admin.put(`/admin/appointments/desks/${desk.id}/hours`).send({ intervals }).expect(200);
    const service = (
      await admin
        .post('/admin/appointments/services')
        .send({
          name: 'Serviciu în sărbători',
          durationMinutes: 30,
          bring: [],
          departmentId: A.departmentId,
          deskIds: [desk.id],
        })
        .expect(201)
    ).body;
    const counts = async () =>
      (
        (
          await admin
            .get(`/admin/appointments/services/${service.id}/slots?from=2030-01-24&days=2`)
            .expect(200)
        ).body as Array<{ slots: unknown[] }>
      ).map((d) => d.slots.length);

    const setup = (await admin.get('/admin/appointments/setup').expect(200)).body;
    expect(setup.holidaysClosed).toBe(true);
    expect(setup.holidays.length).toBeGreaterThanOrEqual(16);
    expect(setup.holidays[0]).toEqual({ day: expect.any(String), name: expect.any(String) });
    expect(await counts()).toEqual([0, 2]);

    // O zi deschisă cu „program diferit”.
    const ex = (
      await admin
        .post('/admin/appointments/exceptions')
        .send({ day: '2030-01-24', kind: 'hours', startMinute: hm(9), endMinute: hm(9, 30) })
        .expect(201)
    ).body;
    expect(await counts()).toEqual([1, 2]);
    await admin.delete(`/admin/appointments/exceptions/${ex.id}`).expect(204);

    // Regula oprită: sărbătoarea e zi obișnuită. Doar adminul; în jurnal.
    await operator.put('/admin/appointments/holidays').send({ holidaysClosed: false }).expect(403);
    await admin.put('/admin/appointments/holidays').send({ holidaysClosed: 'nu' }).expect(400);
    expect(
      (await admin.put('/admin/appointments/holidays').send({ holidaysClosed: false }).expect(200))
        .body,
    ).toEqual({ holidaysClosed: false });
    expect(await counts()).toEqual([2, 2]);
    expect(
      (await otherAdmin.get('/admin/appointments/setup').expect(200)).body.holidaysClosed,
    ).toBe(true);
    const [audit] = await db
      .select({ metadata: schema.auditLog.metadata })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.institutionId, A.institutionId),
          eq(schema.auditLog.action, 'appointment_holidays.updated'),
        ),
      );
    expect(audit!.metadata).toEqual({ holidaysClosed: false });
    await admin.put('/admin/appointments/holidays').send({ holidaysClosed: true }).expect(200);
    expect(await counts()).toEqual([0, 2]);
  });

  it('textul emailurilor: adresare și contact, doar pentru propria primărie; în jurnal', async () => {
    await setAppointments(A.institutionId, true);
    await setAppointments(B.institutionId, true);
    const saved = (
      await admin
        .put('/admin/appointments/messages')
        .send({ greeting: '  Stimate cetățean,  ', contact: 'Tel. 0256 000 000' })
        .expect(200)
    ).body;
    expect(saved).toEqual({ greeting: 'Stimate cetățean,', contact: 'Tel. 0256 000 000' });
    expect((await admin.get('/admin/appointments/setup').expect(200)).body.messages).toEqual(saved);
    // Celelalte setări ale instituției rămân neatinse.
    const [inst] = await db
      .select({ settings: schema.institutions.settings })
      .from(schema.institutions)
      .where(eq(schema.institutions.id, A.institutionId));
    expect(Object.keys(inst!.settings as object).length).toBeGreaterThan(1);
    expect(
      (await otherAdmin.get('/admin/appointments/setup').expect(200)).body.messages,
    ).not.toEqual(saved);
    await operator.put('/admin/appointments/messages').send({ greeting: 'x' }).expect(403);
    await admin
      .put('/admin/appointments/messages')
      .send({ greeting: 'x'.repeat(121) })
      .expect(400);
    // Gol = textul implicit.
    expect(
      (
        await admin
          .put('/admin/appointments/messages')
          .send({ greeting: '', contact: '' })
          .expect(200)
      ).body,
    ).toEqual({ greeting: null, contact: null });
  });
});
