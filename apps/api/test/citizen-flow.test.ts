import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import {
  altchaPayload,
  createUser,
  DEMO,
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

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);
const base = `/public/institutions/${DEMO.north.slug}`;
const uniqueEmail = (tag: string) =>
  `${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`;

/** Fluxul cetățeanului din portal: trimite (email + anti-spam), apoi confirmă din email. */
async function fullSubmit(email: string, extra: Record<string, string> = {}) {
  const req = http()
    .post(`${base}/reports`)
    .field('categoryId', DEMO.north.categoryId)
    .field('lat', '45.75')
    .field('lng', '21.22');
  for (const [k, v] of Object.entries(extra)) req.field(k, v);
  const res = await sendConfirmed(app, req.expect(201), email);
  return res.body as { code: string; trackingToken: string };
}

describe('anti-spam', () => {
  it('o verificare anti-spam nu poate fi refolosită', async () => {
    const payload = await altchaPayload(server);
    const send = (email: string) =>
      http()
        .post(`${base}/reports`)
        .field('categoryId', DEMO.north.categoryId)
        .field('lat', '45.75')
        .field('lng', '21.22')
        .field('email', email)
        .field('altcha', payload);
    await send(uniqueEmail('a')).expect(201);
    const again = await send(uniqueEmail('b')).expect(400);
    expect(again.body.code).toBe('antispam_failed');
  });
});

describe('pagina de urmărire', () => {
  it('arată pașii și mesajele primăriei, dar NU notele interne, numele funcționarilor sau emailul', async () => {
    const email = uniqueEmail('urmarire');
    const { trackingToken, code } = await fullSubmit(email, { address: 'Str. Florilor 3' });

    const operator = await createUser(db, config, { role: 'operator', withTotp: true });
    const agent = await loginFully(server, operator);
    const [r] = await db
      .select({ id: schema.reports.id })
      .from(schema.reports)
      .where(eq(schema.reports.reporterEmail, email));
    await agent
      .post(`/reports/${r!.id}/actions`)
      .send({
        type: 'assign',
        expectedStatus: 'new',
        departmentId: DEMO.north.departmentId,
        title: 'Groapă în carosabil',
        note: 'NOTĂ-INTERNĂ-SECRETĂ',
        publicNote: 'Echipa intervine săptămâna aceasta.',
      })
      .expect(200);

    const res = await http().get(`/public/track/${trackingToken}`).expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toMatchObject({
      code,
      institution: { slug: 'demo-nord', name: DEMO.north.name },
      status: 'assigned',
      title: 'Groapă în carosabil',
      address: 'Str. Florilor 3',
      department: 'Drumuri și trotuare',
      messages: [{ text: 'Echipa intervine săptămâna aceasta.' }],
    });
    expect(res.body.steps.map((s: { status: string }) => s.status)).toEqual([
      'new',
      'validated',
      'assigned',
    ]);
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain('NOTĂ-INTERNĂ-SECRETĂ');
    expect(raw).not.toContain(email);
    expect(raw).not.toContain('Utilizator Test');
    // Termenul legal: 30 de zile de la confirmare (la câteva milisecunde după trimitere).
    const days = (Date.parse(res.body.legalDeadline) - Date.parse(res.body.createdAt)) / 86_400_000;
    expect(days).toBeCloseTo(30, 3);

    // Cetățeanul a fost anunțat pe email, cu mesajul primăriei.
    const mail = sentMail(app).lastTo(email)!;
    expect(mail.subject).toBe(`Sesizarea ${code} a fost preluată`);
    expect(mail.text).toContain('trimisă la Drumuri și trotuare');
    expect(mail.text).toContain('Echipa intervine săptămâna aceasta.');
    expect(mail.text).not.toContain('NOTĂ-INTERNĂ-SECRETĂ');
  });

  it('un link modificat sau inventat nu funcționează', async () => {
    const { trackingToken } = await fullSubmit(uniqueEmail('falsificat'));
    const tampered = (trackingToken[0] === 'A' ? 'B' : 'A') + trackingToken.slice(1);
    await http().get(`/public/track/${tampered}`).expect(404);
    await http()
      .get(`/public/track/${'x'.repeat(43)}`)
      .expect(404);
    await http().get('/public/track/scurt').expect(400);
  });

  it('„Am deja un cod”: linkul se trimite doar dacă numărul și emailul se potrivesc; răspunsul e același', async () => {
    const email = uniqueEmail('am-cod');
    const { code, trackingToken } = await fullSubmit(email);
    const before = sentMail(app).sent.length;

    const wrong = await http()
      .post(`${base}/tracking-link`)
      .send({ code, email: 'altcineva@example.test', altcha: await altchaPayload(server) })
      .expect(202);
    expect(sentMail(app).sent.length).toBe(before);

    const right = await http()
      .post(`${base}/tracking-link`)
      .send({
        code: code.toLowerCase(),
        email: email.toUpperCase(),
        altcha: await altchaPayload(server),
      })
      .expect(202);
    expect(right.body).toEqual(wrong.body);
    expect(sentMail(app).lastTo(email)!.text).toContain(trackingToken);
  });
});

describe('emailurile la schimbarea statusului', () => {
  async function setup() {
    const email = uniqueEmail('status');
    const { code } = await fullSubmit(email);
    const [r] = await db
      .select({ id: schema.reports.id })
      .from(schema.reports)
      .where(eq(schema.reports.reporterEmail, email));
    const operator = await createUser(db, config, { role: 'operator', withTotp: true });
    const agent = await loginFully(server, operator);
    return { email, code, id: r!.id, agent };
  }

  it('respingerea trimite motivul; realocarea internă nu trimite nimic', async () => {
    const a = await setup();
    await a.agent
      .post(`/reports/${a.id}/actions`)
      .send({
        type: 'reject',
        expectedStatus: 'new',
        publicNote: 'Terenul este proprietate privată.',
      })
      .expect(200);
    const mail = sentMail(app).lastTo(a.email)!;
    expect(mail.subject).toBe(`Răspuns la sesizarea ${a.code}`);
    expect(mail.text).toContain('Terenul este proprietate privată.');

    const b = await setup();
    await b.agent
      .post(`/reports/${b.id}/actions`)
      .send({ type: 'assign', expectedStatus: 'new', departmentId: DEMO.north.departmentId })
      .expect(200);
    const count = sentMail(app).sent.filter((m) => m.to === b.email).length;
    await b.agent
      .post(`/reports/${b.id}/actions`)
      .send({ type: 'assign', expectedStatus: 'assigned', departmentId: DEMO.north.departmentId })
      .expect(200);
    expect(sentMail(app).sent.filter((m) => m.to === b.email).length).toBe(count);
  });

  it('dacă emailul nu pleacă, acțiunea operatorului reușește oricum, iar eșecul e înregistrat', async () => {
    const a = await setup();
    const mailer = sentMail(app);
    mailer.failWith = new Error('SMTP indisponibil');
    try {
      await a.agent
        .post(`/reports/${a.id}/actions`)
        .send({ type: 'validate', expectedStatus: 'new' })
        .expect(200);
    } finally {
      mailer.failWith = null;
    }
    const rows = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.reportId, a.id));
    expect(rows.find((n) => n.kind === 'status_validated')).toMatchObject({ status: 'failed' });
    expect(rows.find((n) => n.kind === 'report_received')).toMatchObject({ status: 'sent' });
  });
});
