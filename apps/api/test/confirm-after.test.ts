import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { and, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { makeConfirmToken } from '../src/public/confirm-link.js';
import { PrivacyService } from '../src/privacy/privacy.service.js';
import {
  altchaPayload,
  createUser,
  loginFully,
  ownerDb,
  sendConfirmed,
  sentMail,
  startApp,
} from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;
type Inst = DemoInstitution & { categoryId: string };
// Instituții doar pentru acest fișier (registrul și listele nu sunt încurcate de alte teste).
let inst: Inst;
let other: Inst;

async function newInstitution(tag: string): Promise<Inst> {
  const institutionId = randomUUID();
  const slug = `confirmare-${tag}-${Date.now()}`;
  await db.insert(schema.institutions).values({ id: institutionId, slug, name: `Primăria ${tag}` });
  const [c] = await db
    .insert(schema.categories)
    // Termen scurt: o sesizare neconfirmată ar fi „depășită” dacă termenul ar curge.
    .values({ institutionId, name: 'Câini fără stăpân', slaHours: 1 })
    .returning({ id: schema.categories.id });
  return { institutionId, slug, categoryId: c!.id } as unknown as Inst;
}

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  inst = await newInstitution('a');
  other = await newInstitution('b');
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);
let seq = 0;
const newEmail = () => `cetatean-${Date.now()}-${seq++}@example.test`;

async function photo(): Promise<Buffer> {
  return sharp({ create: { width: 40, height: 30, channels: 3, background: '#888' } })
    .jpeg()
    .toBuffer();
}

/** Trimitere fără cod: emailul + anti-spam. */
async function submit(i: Inst, email: string, opts: { photo?: Buffer; lat?: string } = {}) {
  const req = http()
    .post(`/public/institutions/${i.slug}/reports`)
    .field('categoryId', i.categoryId)
    .field('lat', opts.lat ?? '45.75')
    .field('lng', '21.22')
    .field('email', email)
    .field('altcha', await altchaPayload(server));
  if (opts.photo) req.attach('photo', opts.photo, 'poza.jpg');
  return req.expect(201);
}

async function reportByCode(i: Inst, code: string) {
  const [r] = await db
    .select()
    .from(schema.reports)
    .where(and(eq(schema.reports.institutionId, i.institutionId), eq(schema.reports.code, code)));
  return r!;
}

function confirmTokenFrom(text: string, slug: string): string {
  return text.match(new RegExp(`/${slug}/confirmare/([A-Za-z0-9_-]+)`))![1]!;
}

const confirm = (i: Inst, token: string) =>
  http().post(`/public/institutions/${i.slug}/confirmations/${token}`);

describe('trimite întâi, confirmă după', () => {
  it('fără cod: sesizarea se salvează neconfirmată, fără număr de înregistrare; emailul „Confirmă”', async () => {
    const email = newEmail();
    const res = await submit(inst, email);
    expect(res.body).toMatchObject({ status: 'new', registration: null, confirmed: false });

    const mail = sentMail(app).lastTo(email)!;
    expect(mail.subject).toBe(`Confirmă sesizarea ${res.body.code}`);
    expect(mail.text).toContain(`/${inst.slug}/confirmare/`);
    // Un singur email: niciun „a fost primită” înainte de confirmare.
    expect(sentMail(app).sent.filter((m) => m.to === email)).toHaveLength(1);

    const r = await reportByCode(inst, res.body.code);
    expect(r.emailConfirmedAt).toBeNull();
    expect(r.registrationNumber).toBeNull();

    const view = await http().get(`/public/track/${res.body.trackingToken}`).expect(200);
    expect(view.body).toMatchObject({ confirmed: false, registration: null });
  });

  it('câmpul ascuns completat sau anti-spam lipsă → refuzat', async () => {
    const bot = await http()
      .post(`/public/institutions/${inst.slug}/reports`)
      .field('categoryId', inst.categoryId)
      .field('lat', '45.75')
      .field('lng', '21.22')
      .field('email', newEmail())
      .field('altcha', await altchaPayload(server))
      .field('website', 'http://spam.example')
      .expect(400);
    expect(bot.body.code).toBe('antispam_failed');
    const noAltcha = await http()
      .post(`/public/institutions/${inst.slug}/reports`)
      .field('categoryId', inst.categoryId)
      .field('lat', '45.75')
      .field('lng', '21.22')
      .field('email', newEmail())
      .expect(400);
    expect(noAltcha.body.code).toBe('antispam_failed');
  });

  it('clicul pe „Confirmă”: număr de înregistrare, termen de acum, emailul „a fost primită”; al doilea clic nu schimbă nimic', async () => {
    const email = newEmail();
    const res = await submit(inst, email);
    const token = confirmTokenFrom(sentMail(app).lastTo(email)!.text, inst.slug);

    const before = Date.now();
    const ok = await confirm(inst, token).expect(200);
    expect(ok.body).toMatchObject({
      kind: 'report',
      code: res.body.code,
      viewer: 'reporter',
      alreadyConfirmed: false,
    });
    expect(ok.body.registration).toMatch(/^Nr\. \d+ \/ \d{2}\.\d{2}\.\d{4}$/);
    const r = await reportByCode(inst, res.body.code);
    expect(r.emailConfirmedAt).not.toBeNull();
    expect(r.registrationNumber).not.toBeNull();
    // Termenul (1 oră) pornește la confirmare.
    expect(r.dueAt.getTime()).toBeGreaterThanOrEqual(before + 3_600_000 - 1000);
    expect(sentMail(app).lastTo(email)!.subject).toBe(`Sesizarea ${res.body.code} a fost primită`);

    const count = sentMail(app).sent.length;
    const again = await confirm(inst, token).expect(200);
    expect(again.body).toMatchObject({
      alreadyConfirmed: true,
      registration: ok.body.registration,
    });
    expect(sentMail(app).sent.length).toBe(count);
  });

  it('linkul unei instituții nu confirmă nimic la alta; link fals → 404', async () => {
    const email = newEmail();
    const res = await submit(inst, email);
    const token = confirmTokenFrom(sentMail(app).lastTo(email)!.text, inst.slug);
    expect((await confirm(other, token).expect(404)).body.code).toBe('link_expired');
    const r = await reportByCode(inst, res.body.code);
    const forged = makeConfirmToken(
      { kind: 'report', institutionId: inst.institutionId, reportId: r.id },
      Buffer.alloc(32, 3),
    );
    await confirm(inst, forged).expect(404);
    expect((await reportByCode(inst, res.body.code)).emailConfirmedAt).toBeNull();
  });

  it('sesizările neconfirmate nu consumă numere din registru', async () => {
    const admin = await loginFully(
      server,
      await createUser(db, config, { institution: inst, role: 'admin', withTotp: true }),
    );
    const before = (await admin.get('/admin/registry').expect(200)).body.nextNumber;
    await submit(inst, newEmail());
    await submit(inst, newEmail());
    expect((await admin.get('/admin/registry').expect(200)).body.nextNumber).toBe(before);
  });
});

describe('neconfirmate, în panoul personalului', () => {
  it('etichetă „neconfirmată”, fără „depășit”; filtru care le ascunde; validarea le înregistrează, fără emailuri către adresa neconfirmată', async () => {
    const email = newEmail();
    const res = await submit(inst, email);
    const r = await reportByCode(inst, res.body.code);
    // Ar fi depășită (termen 1 oră) dacă termenul ar curge.
    await db
      .update(schema.reports)
      .set({ dueAt: new Date(Date.now() - 3_600_000) })
      .where(eq(schema.reports.id, r.id));

    const operator = await loginFully(
      server,
      await createUser(db, config, { institution: inst, withTotp: true }),
    );
    const list = (await operator.get('/reports').expect(200)).body;
    const item = list.find((x: { code: string }) => x.code === res.body.code);
    expect(item).toMatchObject({ unconfirmed: true, isOverdue: false });
    const confirmedOnly = (await operator.get('/reports?confirmed=1').expect(200)).body;
    expect(confirmedOnly.map((x: { code: string }) => x.code)).not.toContain(res.body.code);
    const overdue = (await operator.get('/reports?filter=overdue').expect(200)).body;
    expect(overdue.map((x: { code: string }) => x.code)).not.toContain(res.body.code);

    const mails = sentMail(app).sent.length;
    await operator
      .post(`/reports/${r.id}/actions`)
      .send({ type: 'validate', expectedStatus: 'new' })
      .expect(200);
    const after = await reportByCode(inst, res.body.code);
    expect(after.registrationNumber).not.toBeNull();
    expect(after.status).toBe('validated');
    // Adresa neconfirmată nu primește „a fost validată”.
    expect(
      sentMail(app)
        .sent.slice(mails)
        .filter((m) => m.to === email),
    ).toHaveLength(0);

    // Dacă cetățeanul confirmă după validare: primește „a fost primită”, cu același număr.
    const token = makeConfirmToken(
      { kind: 'report', institutionId: inst.institutionId, reportId: r.id },
      config.confirmKey,
    );
    const ok = await confirm(inst, token).expect(200);
    expect(ok.body.alreadyConfirmed).toBe(false);
    expect(sentMail(app).lastTo(email)!.subject).toContain('a fost primită');
  });
});

describe('respingerea automată după 72 de ore', () => {
  it('fără date personale și fără poză; urmă în istoric; confirmarea târzie e refuzată', async () => {
    const email = newEmail();
    const res = await submit(inst, email, { photo: await photo() });
    const r = await reportByCode(inst, res.body.code);
    const token = confirmTokenFrom(sentMail(app).lastTo(email)!.text, inst.slug);
    // O sesizare confirmată, la fel de veche, nu e atinsă.
    const kept = await submit(inst, newEmail());
    const keptRow = await reportByCode(inst, kept.body.code);
    await db
      .update(schema.reports)
      .set({ emailConfirmedAt: new Date() })
      .where(eq(schema.reports.id, keptRow.id));
    await db
      .update(schema.reports)
      .set({ reporterName: 'Ion Test' })
      .where(eq(schema.reports.id, r.id));
    await db
      .update(schema.reports)
      .set({ createdAt: sql`now() - interval '73 hours'` })
      .where(sql`${schema.reports.id} in (${r.id}, ${keptRow.id})`);

    const rejected = await app.get(PrivacyService).rejectUnconfirmed(inst.institutionId);
    expect(rejected).toBeGreaterThanOrEqual(1);

    const after = await reportByCode(inst, res.body.code);
    expect(after).toMatchObject({
      status: 'rejected',
      reporterEmail: null,
      reporterName: null,
      description: null,
      registrationNumber: null,
    });
    expect(after.personalDataRemovedAt).not.toBeNull();
    const photos = await db
      .select()
      .from(schema.attachments)
      .where(eq(schema.attachments.reportId, r.id));
    expect(photos).toHaveLength(0);
    const [last] = await db
      .select({ note: schema.reportStatusHistory.note, to: schema.reportStatusHistory.toStatus })
      .from(schema.reportStatusHistory)
      .where(eq(schema.reportStatusHistory.reportId, r.id))
      .orderBy(sql`${schema.reportStatusHistory.id} desc`)
      .limit(1);
    expect(last).toMatchObject({ to: 'rejected' });
    expect(last!.note).toContain('nu a fost confirmat');
    expect((await reportByCode(inst, kept.body.code)).status).toBe('new');

    expect((await confirm(inst, token).expect(409)).body.code).toBe('report_cancelled');
  });
});

describe('„Mă afectează și pe mine” fără cod', () => {
  it('se numără doar după confirmare; o sesizare neconfirmată nu e propusă altora', async () => {
    // Sesizarea existentă, confirmată de autor.
    const main = await sendConfirmed(
      app,
      http()
        .post(`/public/institutions/${inst.slug}/reports`)
        .field('categoryId', inst.categoryId)
        .field('lat', '45.7601')
        .field('lng', '21.22')
        .expect(201),
    );
    expect(main.body.confirmed).toBe(true);

    const email = newEmail();
    const pending = await http()
      .post(`/public/institutions/${inst.slug}/reports/${main.body.code}/support`)
      .send({ email, altcha: await altchaPayload(server) })
      .expect(200);
    expect(pending.body).toEqual({ code: main.body.code, pending: true });
    const mail = sentMail(app).lastTo(email)!;
    expect(mail.subject).toBe(`Confirmă susținerea sesizării ${main.body.code}`);

    const view = async () =>
      (await http().get(`/public/track/${main.body.trackingToken}`).expect(200)).body;
    expect((await view()).supporters).toBe(0);
    const ok = await confirm(inst, confirmTokenFrom(mail.text, inst.slug)).expect(200);
    expect(ok.body).toMatchObject({
      kind: 'support',
      viewer: 'supporter',
      alreadyConfirmed: false,
      ownReport: false,
    });
    expect((await view()).supporters).toBe(1);
    expect(sentMail(app).lastTo(email)!.subject).toBe(`Ai susținut sesizarea ${main.body.code}`);

    // O sesizare neconfirmată în același loc nu apare la „sesizări în apropiere”.
    const unconfirmed = await submit(inst, newEmail(), { lat: '45.7602' });
    const nearby = await http()
      .get(`/public/institutions/${inst.slug}/nearby`)
      .query({ categoryId: inst.categoryId, lat: '45.7601', lng: '21.22' })
      .expect(200);
    const codes = nearby.body.map((n: { code: string }) => n.code);
    expect(codes).toContain(main.body.code);
    expect(codes).not.toContain(unconfirmed.body.code);
  });

  it('autorul își „susține” propria sesizare: nu se numără, iar răspunsul spune clar că e a lui', async () => {
    const author = newEmail();
    const main = await sendConfirmed(
      app,
      http()
        .post(`/public/institutions/${inst.slug}/reports`)
        .field('categoryId', inst.categoryId)
        .field('lat', '45.7611')
        .field('lng', '21.22')
        .expect(201),
      author,
    );
    // Cererea arată la fel pentru oricine (nu dezvăluie cine e autorul).
    const pending = await http()
      .post(`/public/institutions/${inst.slug}/reports/${main.body.code}/support`)
      .send({ email: author.toUpperCase(), altcha: await altchaPayload(server) })
      .expect(200);
    expect(pending.body).toEqual({ code: main.body.code, pending: true });
    const ok = await confirm(
      inst,
      confirmTokenFrom(sentMail(app).lastTo(author)!.text, inst.slug),
    ).expect(200);
    expect(ok.body).toMatchObject({ kind: 'support', viewer: 'reporter', ownReport: true });
    const view = (await http().get(`/public/track/${main.body.trackingToken}`).expect(200)).body;
    expect(view.supporters).toBe(0);
  });
});
