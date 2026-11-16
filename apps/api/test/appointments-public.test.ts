import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { and, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, toLocal } from '../src/appointments/slots.js';
import type { AppConfig } from '../src/config.js';
import {
  altchaPayload,
  createUser,
  DEMO,
  loginFully,
  ownerDb,
  sentMail,
  startApp,
} from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;
let admin: Agent;

const A = DEMO.north;
const B = DEMO.south;
const base = `/public/institutions/${A.slug}/appointments`;
const http = () => request(server as never);
let serviceId: string;
let approvalServiceId: string;
const otherServices: string[] = [];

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

let n = 0;
const email = (tag: string) => `${tag}-${Date.now()}-${n++}@example.test`;

/** Orele libere dintr-o zi de peste câteva zile (programul e în fiecare zi, 08–20). */
async function freeSlots(id = serviceId, inDays = 3): Promise<string[]> {
  const from = addDays(toLocal(new Date()).day, inDays);
  const res = await http().get(`${base}/services/${id}/slots?from=${from}&days=1`).expect(200);
  return (res.body as Array<{ slots: Array<{ startsAt: string }> }>)[0]!.slots.map(
    (s) => s.startsAt,
  );
}

async function book(over: Record<string, unknown> = {}, status?: number) {
  const res = await http()
    .post(base)
    .send({
      serviceId,
      name: 'Ana Test',
      email: email('ana'),
      altcha: await altchaPayload(server),
      ...over,
    });
  if (status !== undefined) expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res;
}

function linkFrom(to: string, path: 'programari/confirma' | 'programarea-mea'): string {
  const mail = sentMail(app).lastTo(to);
  const m = new RegExp(`/${A.slug}/${path}/([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
  if (!m) throw new Error(`Fără link ${path} în emailul către ${to}`);
  return m[1]!;
}

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  admin = await loginFully(server, await createUser(db, config, { role: 'admin', withTotp: true }));
  await setAppointments(A.institutionId, true);
  const desk = (
    await admin
      .post('/admin/appointments/desks')
      .send({ name: `Ghișeul public ${Date.now()}`, location: 'Parter' })
      .expect(201)
  ).body;
  const intervals = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    startMinute: 8 * 60,
    endMinute: 20 * 60,
  }));
  await admin.put(`/admin/appointments/desks/${desk.id}/hours`).send({ intervals }).expect(200);
  const mk = async (name: string, requiresApproval = false) =>
    (
      await admin
        .post('/admin/appointments/services')
        .send({
          name,
          durationMinutes: 30,
          bring: ['Actul de identitate'],
          departmentId: A.departmentId,
          deskIds: [desk.id],
          requiresApproval,
        })
        .expect(201)
    ).body.id as string;
  serviceId = await mk(`Ridicare act ${Date.now()}`);
  approvalServiceId = await mk(`Audiență ${Date.now()}`, true);
  for (let i = 0; i < 3; i++) otherServices.push(await mk(`Alt serviciu ${i} ${Date.now()}`));
  await admin
    .put('/admin/appointments/messages')
    .send({ contact: 'Tel. 0256 000 000' })
    .expect(200);
});

afterAll(async () => {
  await setAppointments(A.institutionId, false);
  await setAppointments(B.institutionId, false);
  await app.close();
  await closeDb();
});

describe('programările cetățenilor', () => {
  it('funcția oprită: rutele nu există (404)', async () => {
    await setAppointments(B.institutionId, false);
    await http().get(`/public/institutions/${B.slug}/appointments/services`).expect(404);
  });

  it('pagina primăriei arată programările doar cu funcția pornită și cel puțin un serviciu', async () => {
    const page = (slug: string) => http().get(`/public/institutions/${slug}`).expect(200);
    expect((await page(A.slug)).body.features.appointments).toBe(true);
    // Primăria B: funcția pornită, dar fără servicii configurate.
    await setAppointments(B.institutionId, true);
    const [service] = await db
      .select({ id: schema.appointmentServices.id })
      .from(schema.appointmentServices)
      .where(eq(schema.appointmentServices.institutionId, B.institutionId))
      .limit(1);
    if (!service) expect((await page(B.slug)).body.features.appointments).toBe(false);
    await setAppointments(B.institutionId, false);
    expect((await page(B.slug)).body.features.appointments).toBe(false);
  });

  it('serviciile și orele libere nu arată ghișeele interne', async () => {
    const { services, retentionDays } = (await http().get(`${base}/services`).expect(200)).body;
    expect(retentionDays).toBe(90);
    const s = services.find((x: { id: string }) => x.id === serviceId);
    expect(s).toMatchObject({ durationMinutes: 30, bring: ['Actul de identitate'] });
    expect(JSON.stringify(services)).not.toContain('desk');
    const res = await http().get(`${base}/services/${serviceId}/slots?days=2`).expect(200);
    expect(JSON.stringify(res.body)).not.toContain('desk');
  });

  it('rezervare → confirmare (cu calendar) → mutare → anulare; totul în jurnal', async () => {
    const [first, second] = await freeSlots();
    const to = email('flux');
    const booked = await book({ email: to, startsAt: first, phone: '0722 000 000' }, 201);
    expect(booked.body.code).toMatch(/^P-\d{4}-\d{6}$/);
    expect(booked.body.holdMinutes).toBe(30);
    // Ora e ținută: nu mai apare liberă.
    expect(await freeSlots()).not.toContain(first);

    const confirmToken = linkFrom(to, 'programari/confirma');
    const confirmed = (await http().post(`${base}/confirm/${confirmToken}`).expect(200)).body;
    expect(confirmed).toMatchObject({
      status: 'confirmed',
      code: booked.body.code,
      canChange: true,
    });
    expect(confirmed.location).toContain('Parter');
    const mail = sentMail(app).lastTo(to)!;
    expect(mail.attachments?.[0]?.content).toContain('BEGIN:VCALENDAR');
    // A doua confirmare nu mai trimite nimic.
    const count = sentMail(app).sent.filter((m) => m.to === to).length;
    const again = (await http().post(`${base}/confirm/${confirmToken}`).expect(200)).body;
    expect(again.alreadyConfirmed).toBe(true);
    expect(sentMail(app).sent.filter((m) => m.to === to)).toHaveLength(count);

    const manage = linkFrom(to, 'programarea-mea');
    expect(manage.length).toBeGreaterThan(40);
    const details = (await http().get(`${base}/manage/${confirmed.manageToken}`).expect(200)).body;
    expect(details).toMatchObject({ status: 'confirmed', bring: ['Actul de identitate'] });
    expect(details).not.toHaveProperty('email');

    const moved = (
      await http()
        .post(`${base}/manage/${confirmed.manageToken}/reschedule`)
        .send({ startsAt: second })
        .expect(200)
    ).body;
    expect(new Date(moved.startsAt).toISOString()).toBe(second);
    expect(await freeSlots()).toContain(first);
    expect(sentMail(app).lastTo(to)!.subject).toContain('mutată');

    await http().post(`${base}/manage/${confirmed.manageToken}/cancel`).expect(200);
    expect(sentMail(app).lastTo(to)!.attachments?.[0]?.content).toContain('METHOD:CANCEL');
    expect(await freeSlots()).toContain(second);
    const closed = await http().post(`${base}/manage/${confirmed.manageToken}/cancel`).expect(409);
    expect(closed.body.code).toBe('appointment_closed');

    const [row] = await db
      .select()
      .from(schema.appointments)
      .where(eq(schema.appointments.code, booked.body.code));
    expect(row).toMatchObject({ status: 'cancelled_by_citizen', phone: '0722 000 000' });
    const actions = (
      await db
        .select({ action: schema.auditLog.action })
        .from(schema.auditLog)
        .where(
          and(
            eq(schema.auditLog.institutionId, A.institutionId),
            eq(schema.auditLog.entityId, row!.id),
          ),
        )
    ).map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'appointment.booked',
        'appointment.confirmed',
        'appointment.rescheduled_by_citizen',
        'appointment.cancelled_by_citizen',
      ]),
    );
  });

  it('neconfirmată la timp: ora se eliberează, confirmarea întârziată e refuzată', async () => {
    const [slot] = await freeSlots(serviceId, 4);
    const to = email('intarziat');
    const booked = await book({ email: to, startsAt: slot }, 201);
    await db
      .update(schema.appointments)
      .set({ holdExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.appointments.code, booked.body.code));
    expect(await freeSlots(serviceId, 4)).toContain(slot);
    const late = await http().post(`${base}/confirm/${linkFrom(to, 'programari/confirma')}`);
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('appointment_expired');
    // Altcineva poate lua ora.
    await book({ startsAt: slot }, 201);
  });

  it('două rezervări simultane pe ultima oră liberă: câștigă una', async () => {
    const [slot] = await freeSlots(serviceId, 5);
    const results = await Promise.all([book({ startsAt: slot }), book({ startsAt: slot })]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.code).toBe('slot_taken');
  });

  it('ore care nu sunt oferite (în trecut, în afara programului) → refuzate', async () => {
    const past = new Date(Date.now() - 86_400_000).toISOString();
    expect((await book({ startsAt: past })).body.code).toBe('slot_taken');
    const [slot] = await freeSlots(serviceId, 6);
    const odd = new Date(new Date(slot!).getTime() + 7 * 60_000).toISOString();
    expect((await book({ startsAt: odd })).body.code).toBe('slot_taken');
  });

  it('limite: o programare activă pe serviciu și cel mult 3 pe email (cu contactul primăriei)', async () => {
    const to = email('limite');
    const slots = await freeSlots(serviceId, 7);
    await book({ email: to, startsAt: slots[0] }, 201);
    const same = await book({ email: to.toUpperCase(), startsAt: slots[1] }, 409);
    expect(same.body).toMatchObject({ code: 'already_booked', contact: 'Tel. 0256 000 000' });
    await book({ email: to, serviceId: otherServices[0], startsAt: slots[2] }, 201);
    await book({ email: to, serviceId: otherServices[1], startsAt: slots[3] }, 201);
    const many = await book({ email: to, serviceId: otherServices[2], startsAt: slots[4] });
    expect(many.status).toBe(409);
    expect(many.body.code).toBe('too_many_active');
  });

  it('serviciu cu aprobare: după confirmare așteaptă primăria', async () => {
    const [slot] = await freeSlots(approvalServiceId, 8);
    const to = email('audienta');
    await book({ email: to, serviceId: approvalServiceId, startsAt: slot }, 201);
    const res = await http()
      .post(`${base}/confirm/${linkFrom(to, 'programari/confirma')}`)
      .expect(200);
    expect(res.body.status).toBe('awaiting_approval');
    expect(sentMail(app).lastTo(to)!.subject).toContain('a ajuns');
  });

  it('linkuri: altă primărie, alt fel de link, modificat → nu dezvăluie nimic', async () => {
    await setAppointments(B.institutionId, true);
    const [slot] = await freeSlots(serviceId, 9);
    const to = email('linkuri');
    await book({ email: to, startsAt: slot }, 201);
    const token = linkFrom(to, 'programari/confirma');
    const otherBase = `/public/institutions/${B.slug}/appointments`;
    expect((await http().post(`${otherBase}/confirm/${token}`)).status).toBe(404);
    // Linkul de confirmare nu merge ca link „Mută sau anulează”.
    expect((await http().get(`${base}/manage/${token}`)).status).toBe(404);
    const tampered = token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA');
    expect((await http().post(`${base}/confirm/${tampered}`)).status).toBe(404);
    expect((await http().post(`${base}/confirm/abc`)).status).toBe(400);
  });

  it('fără anti-spam sau cu câmpul-capcană completat → refuzat', async () => {
    const [slot] = await freeSlots(serviceId, 10);
    const noAltcha = await http()
      .post(base)
      .send({ serviceId, startsAt: slot, name: 'Robot', email: email('robot'), altcha: 'x' });
    expect(noAltcha.body.code).toBe('antispam_failed');
    const honeypot = await book({ startsAt: slot, website: 'http://spam.test' });
    expect(honeypot.body.code).toBe('antispam_failed');
  });
});
