import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { romaniaNow } from '../src/jobs/deadlines.service.js';
import { JobsService } from '../src/jobs/jobs.service.js';
import {
  createUser,
  DEMO,
  loginFully,
  ownerDb,
  sentMail,
  startApp,
  verifiedEmail,
} from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;
let jobs: JobsService;
let adminEmail: string;

const H = 3_600_000;

beforeAll(async () => {
  ({ app, server, config } = await startApp({
    STAFF_BASE_URL: 'http://panou.test',
    DIGEST_HOUR: '0',
  }));
  ({ db, close: closeDb } = ownerDb());
  jobs = app.get(JobsService);
  adminEmail = (await createUser(db, config, { role: 'admin', institution: DEMO.south })).email;
  // Pornim de la o situație curată: sesizările altor teste nu trebuie să încurce numărătoarea.
  await jobs.runOnce();
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

beforeEach(() => {
  sentMail(app).sent.length = 0;
});

/** Sesizare la Primăria Sud, cu termenul la `dueInMs` de acum (negativ = depășit). */
async function reportDue(dueInMs: number, opts: { department?: boolean; assignee?: string } = {}) {
  const res = await request(server as never)
    .post(`/public/institutions/${DEMO.south.slug}/reports`)
    .field('categoryId', DEMO.south.categoryId)
    .field('lat', '46.18')
    .field('lng', '21.31')
    .field('description', 'Groapă pentru testul de termene')
    .field('emailToken', (await verifiedEmail(db, DEMO.south)).token)
    .expect(201);
  const [r] = await db
    .select({ id: schema.reports.id })
    .from(schema.reports)
    .where(
      and(
        eq(schema.reports.code, res.body.code),
        eq(schema.reports.institutionId, DEMO.south.institutionId),
      ),
    );
  await db
    .update(schema.reports)
    .set({
      dueAt: new Date(Date.now() + dueInMs),
      ...(opts.department
        ? { departmentId: DEMO.south.departmentId, status: 'assigned' as const }
        : {}),
      ...(opts.assignee ? { assigneeId: opts.assignee } : {}),
    })
    .where(eq(schema.reports.id, r!.id));
  return { id: r!.id, code: res.body.code as string };
}

// Doar alertele de termen (nu și emailurile către cetățean, ex. „a fost primită”).
const mailsFor = (code: string) =>
  sentMail(app).sent.filter((m) => m.subject.includes(code) && /Termen/.test(m.subject));

describe('alerte de termen', () => {
  it('cu o zi înainte: departamentul și responsabilul primesc alerta, o singură dată', async () => {
    const worker = await createUser(db, config, { role: 'field_worker', institution: DEMO.south });
    const r = await reportDue(10 * H, { department: true, assignee: worker.id });

    const first = await jobs.runOnce();
    expect(first.ran).toBe(true);
    const mails = mailsFor(r.code);
    expect(mails.map((m) => m.to).sort()).toEqual(
      ['drumuri@demo-sud.example.test', worker.email].sort(),
    );
    expect(mails[0]!.subject).toMatch(/^Termen aproape: sesizarea SZ-/);
    expect(mails[0]!.text).toContain(`http://panou.test/?id=${r.id}`);

    // A doua rulare nu mai trimite nimic pentru aceeași sesizare.
    await jobs.runOnce();
    expect(mailsFor(r.code)).toHaveLength(2);
  });

  it('la depășire: alertă și către admini', async () => {
    const r = await reportDue(-2 * H, { department: true });
    await jobs.runOnce();
    const mails = mailsFor(r.code);
    expect(mails.map((m) => m.to)).toEqual(
      expect.arrayContaining(['drumuri@demo-sud.example.test', adminEmail]),
    );
    expect(mails[0]!.subject).toBe(`! Termen depășit: sesizarea ${r.code}`);
  });

  it('o sesizare nealocată, aproape de termen: anunțați adminii', async () => {
    const r = await reportDue(5 * H);
    await jobs.runOnce();
    expect(mailsFor(r.code).map((m) => m.to)).toContain(adminEmail);
  });

  it('sesizările rezolvate sau cu termen îndepărtat nu generează alerte', async () => {
    const far = await reportDue(5 * 24 * H, { department: true });
    const done = await reportDue(-H, { department: true });
    await db
      .update(schema.reports)
      .set({ status: 'resolved' })
      .where(eq(schema.reports.id, done.id));
    await jobs.runOnce();
    expect(mailsFor(far.code)).toHaveLength(0);
    expect(mailsFor(done.code)).toHaveLength(0);
  });

  it('dacă termenul se prelungește, alerta poate pleca din nou pentru noul termen', async () => {
    const r = await reportDue(-H, { department: true });
    await jobs.runOnce();
    const before = mailsFor(r.code).length;
    await db
      .update(schema.reports)
      .set({ dueAt: new Date(Date.now() - 30 * 60_000) })
      .where(eq(schema.reports.id, r.id));
    await jobs.runOnce();
    expect(mailsFor(r.code).length).toBeGreaterThan(before);
  });

  it('două rulări simultane (ex. două servere) nu trimit alerte duble', async () => {
    const r = await reportDue(-H, { department: true });
    const results = await Promise.all([jobs.runOnce(), jobs.runOnce()]);
    expect(results.filter((x) => x.ran).length).toBeGreaterThanOrEqual(1);
    const recipients = mailsFor(r.code).map((m) => m.to);
    expect(new Set(recipients).size).toBe(recipients.length);
  });
});

describe('rezumatul zilnic', () => {
  it('o dată pe zi, către admini, cu sesizările depășite', async () => {
    await reportDue(-3 * H, { department: true });
    // Ștergem rezumatul de azi (dacă a rulat deja în alt test), ca să-l putem verifica.
    await db
      .delete(schema.dailyDigests)
      .where(
        and(
          eq(schema.dailyDigests.institutionId, DEMO.south.institutionId),
          eq(schema.dailyDigests.day, romaniaNow().day),
        ),
      );
    await jobs.runOnce();
    const digest = sentMail(app).sent.filter(
      (m) => m.to === adminEmail && m.subject.startsWith('Rezumat zilnic'),
    );
    expect(digest).toHaveLength(1);
    expect(digest[0]!.text).toContain('http://panou.test/?filtru=depasit');

    await jobs.runOnce();
    expect(
      sentMail(app).sent.filter(
        (m) => m.subject.startsWith('Rezumat zilnic') && m.to === adminEmail,
      ),
    ).toHaveLength(1);
  });

  it('ora din România se calculează corect (inclusiv trecerea la ora de vară)', () => {
    expect(romaniaNow(new Date('2026-10-14T21:30:00Z'))).toEqual({ day: '2026-10-15', hour: 0 });
    expect(romaniaNow(new Date('2026-01-10T05:59:00Z'))).toEqual({ day: '2026-01-10', hour: 7 });
  });
});

describe('retrimiterea emailurilor eșuate', () => {
  it('un email eșuat se retrimite automat; după trimitere, conținutul e șters', async () => {
    const mailer = sentMail(app);
    const operator = await createUser(db, config, {
      role: 'operator',
      institution: DEMO.south,
      withTotp: true,
    });
    const agent = await loginFully(server, operator);
    const r = await reportDue(30 * 24 * H);

    mailer.failWith = new Error('SMTP indisponibil');
    try {
      await agent
        .post(`/reports/${r.id}/actions`)
        .send({ type: 'validate', expectedStatus: 'new' })
        .expect(200);
    } finally {
      mailer.failWith = null;
    }
    const failed = async () =>
      (
        await db
          .select()
          .from(schema.notifications)
          .where(
            and(
              eq(schema.notifications.reportId, r.id),
              eq(schema.notifications.kind, 'status_validated'),
            ),
          )
      )[0]!;
    expect(await failed()).toMatchObject({ status: 'failed', attempts: 1 });
    expect((await failed()).subject).toContain(r.code);
    expect((await failed()).bodyText).toContain('validată');

    // „Trece timpul” până la următoarea încercare.
    await db
      .update(schema.notifications)
      .set({ nextAttemptAt: new Date(Date.now() - 1000) })
      .where(eq(schema.notifications.id, (await failed()).id));
    const summary = await jobs.runOnce();
    expect(summary.retried).toBeGreaterThanOrEqual(1);

    const after = await failed();
    expect(after).toMatchObject({ status: 'sent', attempts: 2, bodyText: null, subject: null });
    expect(
      mailer.sent.some((m) => m.subject.includes(r.code) && m.subject.includes('validată')),
    ).toBe(true);
  });

  it('codurile de confirmare nu se retrimit (expiră oricum în 15 minute)', async () => {
    const [n] = await db
      .insert(schema.notifications)
      .values({
        institutionId: DEMO.south.institutionId,
        kind: 'email_code',
        recipient: 'x@example.test',
        status: 'failed',
      })
      .returning();
    await jobs.runOnce();
    const [after] = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.id, n!.id));
    expect(after).toMatchObject({ status: 'failed', attempts: 1 });
  });
});

describe('timpul mediu de rezolvare', () => {
  it('apare în cifrele panoului, în zile', async () => {
    const admin = await createUser(db, config, {
      role: 'admin',
      institution: DEMO.south,
      withTotp: true,
    });
    const agent = await loginFully(server, admin);
    const r = await reportDue(30 * 24 * H);
    // Simulăm: primită acum 3 zile, rezolvată acum.
    await db
      .update(schema.reports)
      .set({ createdAt: new Date(Date.now() - 3 * 24 * H) })
      .where(eq(schema.reports.id, r.id));
    await db.insert(schema.reportStatusHistory).values({
      institutionId: DEMO.south.institutionId,
      reportId: r.id,
      fromStatus: 'in_progress',
      toStatus: 'resolved',
    });
    const stats = (await agent.get('/reports/stats').expect(200)).body;
    expect(typeof stats.avgResolutionDays).toBe('number');
    expect(stats.avgResolutionDays).toBeGreaterThan(0);
  });
});
