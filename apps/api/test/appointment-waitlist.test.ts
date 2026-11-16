import type { INestApplication } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { and, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppointmentJobsService } from '../src/appointments/appointment-jobs.service.js';
import { exportWaitlist, eraseWaitlist } from '../src/appointments/appointment-privacy.js';
import { addDays, toLocal, weekdayOf } from '../src/appointments/slots.js';
import { altchaPayload, DEMO, ownerDb, sentMail, startApp } from './helpers.js';

let app: INestApplication;
let server: unknown;
let db: Db;
let closeDb: () => Promise<void>;
let jobs: AppointmentJobsService;

const A = DEMO.north;
const base = `/public/institutions/${A.slug}/appointments`;
const http = () => request(server as never);
let n = 0;
const email = (tag: string) => `${tag}-${Date.now()}-${n++}@example.test`;
const today = toLocal(new Date()).day;
// Ghișeul lucrează doar în ziua săptămânii de peste 7 zile: prima oră liberă e atunci.
const firstDay = addDays(today, 7);
let serviceId: string;
let deskId: string;

async function setAppointments(on: boolean) {
  await db
    .update(schema.institutions)
    .set({
      features: sql`features || ${JSON.stringify({ appointments: on })}::jsonb`,
      // Zile socotite de azi: fără sărbători, ca testul să nu depindă de data rulării.
      settings: sql`jsonb_set(settings, '{appointments}', coalesce(settings->'appointments', '{}'::jsonb) || '{"holidaysClosed": false}'::jsonb)`,
    })
    .where(eq(schema.institutions.id, A.institutionId));
}

async function join(to: string, id = serviceId) {
  return http()
    .post(`${base}/waitlist`)
    .send({ serviceId: id, email: to, altcha: await altchaPayload(server) });
}

/** Linkul (tokenul) din ultimul email către adresă: „confirma” sau „renunta”. */
function tokenFrom(to: string, kind: 'confirma' | 'renunta'): string {
  const text = sentMail(app).lastTo(to)?.text ?? '';
  const m = new RegExp(`/${A.slug}/programari/anunta/${kind}/([A-Za-z0-9_-]+)`).exec(text);
  if (!m) throw new Error(`Fără link ${kind} în emailul către ${to}`);
  return m[1]!;
}

const mails = (to: string) => sentMail(app).sent.filter((m) => m.to === to);
const entries = (to: string) =>
  db
    .select()
    .from(schema.appointmentWaitlist)
    .where(sql`lower(${schema.appointmentWaitlist.email}) = ${to}`);

beforeAll(async () => {
  ({ app, server } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  jobs = app.get(AppointmentJobsService);
  await setAppointments(true);
  const [desk] = await db
    .insert(schema.appointmentDesks)
    .values({ institutionId: A.institutionId, name: `Ghișeul așteptare ${Date.now()}` })
    .returning();
  deskId = desk!.id;
  await db.insert(schema.appointmentHours).values({
    institutionId: A.institutionId,
    deskId,
    weekday: weekdayOf(firstDay),
    startMinute: 8 * 60,
    endMinute: 9 * 60,
  });
  // Azi e aceeași zi a săptămânii: închis, ca prima oră liberă să fie mereu peste 7 zile.
  await db.insert(schema.appointmentExceptions).values({
    institutionId: A.institutionId,
    deskId,
    day: today,
    kind: 'closed',
  });
  const [service] = await db
    .insert(schema.appointmentServices)
    .values({
      institutionId: A.institutionId,
      name: `Serviciu așteptare ${Date.now()}`,
      durationMinutes: 30,
      departmentId: A.departmentId,
    })
    .returning();
  serviceId = service!.id;
  await db
    .insert(schema.appointmentServiceDesks)
    .values({ institutionId: A.institutionId, serviceId, deskId });
});

afterAll(async () => {
  await setAppointments(false);
  await app.close();
  await closeDb();
});

describe('lista de așteptare', () => {
  it('înscriere: emailul de confirmare (cu renunțare); repetarea nu mai trimite nimic', async () => {
    const to = email('asteptare');
    const res = await join(to.toUpperCase());
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    expect(res.body).toEqual({ ok: true, days: 30 });
    const mail = sentMail(app).lastTo(to)!;
    expect(mail.subject).toContain('Confirmă');
    expect(mail.text).toContain('Nu mai vreau să fiu anunțat');
    tokenFrom(to, 'confirma');
    tokenFrom(to, 'renunta');
    const [entry] = await entries(to);
    expect(entry!.confirmedAt).toBeNull();
    // Prima oră liberă la înscriere: ziua de peste o săptămână, 08:00.
    expect(toLocal(entry!.firstFreeAt!)).toEqual({ day: firstDay, minute: 8 * 60 });

    expect((await join(to)).status).toBe(202);
    expect(mails(to)).toHaveLength(1);
    expect(await entries(to)).toHaveLength(1);
    // Serviciu inexistent: 404; fără verificarea anti-robot: refuzat.
    expect((await join(to, '00000000-0000-4000-8000-000000000999')).status).toBe(404);
    const robot = await http().post(`${base}/waitlist`).send({ serviceId, email: to, altcha: 'x' });
    expect(robot.status).toBeGreaterThanOrEqual(400);
  });

  it('confirmare: linkul potrivit, doar la primăria lui; repetarea nu schimbă nimic', async () => {
    const to = email('confirmare');
    await join(to);
    const token = tokenFrom(to, 'confirma');
    // Linkul de renunțare nu confirmă; altă primărie nu-l recunoaște.
    await http()
      .post(`${base}/waitlist/confirm/${tokenFrom(to, 'renunta')}`)
      .expect(404);
    await http()
      .post(`/public/institutions/${DEMO.south.slug}/appointments/waitlist/confirm/${token}`)
      .expect((r) => expect([404]).toContain(r.status));
    const ok = (await http().post(`${base}/waitlist/confirm/${token}`).expect(200)).body;
    expect(ok.serviceId).toBe(serviceId);
    expect(ok.service).toMatch(/^Serviciu așteptare/);
    const [entry] = await entries(to);
    expect(entry!.confirmedAt).not.toBeNull();
    await http().post(`${base}/waitlist/confirm/${token}`).expect(200);
  });

  it('o oră mai devreme: anunțați doar cei confirmați, o singură dată; apoi înscrierea dispare', async () => {
    const confirmed = email('anuntat');
    const pending = email('neconfirmat');
    await join(confirmed);
    await http()
      .post(`${base}/waitlist/confirm/${tokenFrom(confirmed, 'confirma')}`)
      .expect(200);
    await join(pending);

    // Nimic nou: prima oră liberă e aceeași ca la înscriere.
    expect((await jobs.run(A.institutionId)).waitlist).toBe(0);
    expect(mails(confirmed)).toHaveLength(1);

    // Se deschide o oră mai devreme (program diferit pe ghișeu, peste 2 zile).
    const earlier = addDays(today, 2);
    await db.insert(schema.appointmentExceptions).values({
      institutionId: A.institutionId,
      deskId,
      day: earlier,
      kind: 'hours',
      startMinute: 10 * 60,
      endMinute: 10 * 60 + 30,
    });
    const result = await jobs.run(A.institutionId);
    expect(result.waitlist).toBeGreaterThanOrEqual(1);
    const open = mails(confirmed).at(-1)!;
    expect(open.subject).toContain('S-a eliberat o oră');
    expect(open.text).toContain(`/${A.slug}/programari?serviciu=${serviceId}`);
    expect(mails(pending)).toHaveLength(1); // doar confirmarea
    expect(await entries(confirmed)).toHaveLength(0);
    expect(await entries(pending)).toHaveLength(1);

    await jobs.run(A.institutionId);
    expect(mails(confirmed)).toHaveLength(2);
    const [audit] = await db
      .select({ metadata: schema.auditLog.metadata })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.institutionId, A.institutionId),
          eq(schema.auditLog.action, 'appointment_waitlist.notified'),
          eq(schema.auditLog.entityId, serviceId),
        ),
      );
    expect(audit!.metadata).toMatchObject({ count: expect.any(Number) });
  });

  it('renunțare: înscrierea se șterge; neconfirmatele vechi și cele expirate dispar singure', async () => {
    const to = email('renunta');
    await join(to);
    const leave = tokenFrom(to, 'renunta');
    await http().post(`${base}/waitlist/leave/${leave}`).expect(200);
    expect(await entries(to)).toHaveLength(0);
    await http().post(`${base}/waitlist/leave/${leave}`).expect(200);
    // Linkul de confirmare nu mai găsește nimic.
    await http()
      .post(`${base}/waitlist/confirm/${tokenFrom(to, 'confirma')}`)
      .expect(404);

    const old = email('vechi');
    const expired = email('expirat');
    await join(old);
    await join(expired);
    await db
      .update(schema.appointmentWaitlist)
      .set({ createdAt: new Date(Date.now() - 25 * 3_600_000) })
      .where(eq(schema.appointmentWaitlist.email, old));
    await db
      .update(schema.appointmentWaitlist)
      .set({ confirmedAt: new Date(), expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.appointmentWaitlist.email, expired));
    await jobs.run(A.institutionId);
    expect(await entries(old)).toHaveLength(0);
    expect(await entries(expired)).toHaveLength(0);
  });

  it('date personale: înscrierile apar la export și se șterg la cerere', async () => {
    const to = email('gdpr');
    await join(to);
    const exported = await withTenant(db, A.institutionId, (tx) =>
      exportWaitlist(tx, A.institutionId, to),
    );
    expect(exported).toHaveLength(1);
    expect(exported[0]!.service).toMatch(/^Serviciu așteptare/);
    const erased = await withTenant(db, A.institutionId, (tx) =>
      eraseWaitlist(tx, A.institutionId, to),
    );
    expect(erased).toBe(1);
    expect(await entries(to)).toHaveLength(0);
  });

  it('cel mult 5 înscrieri pe email (fără să spunem asta: răspunsul e același)', async () => {
    const to = email('multe');
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) {
      const [s] = await db
        .insert(schema.appointmentServices)
        .values({
          institutionId: A.institutionId,
          name: `Serviciu limită ${i} ${Date.now()}`,
          durationMinutes: 30,
          departmentId: A.departmentId,
        })
        .returning();
      ids.push(s!.id);
    }
    for (const id of ids) expect((await join(to, id)).status).toBe(202);
    expect(await entries(to)).toHaveLength(5);
    expect(mails(to)).toHaveLength(5);
  });
});
