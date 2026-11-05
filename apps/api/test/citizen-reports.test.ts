import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  altchaPayload,
  citizenEmail,
  ownerDb,
  sendConfirmed,
  sentMail,
  startApp,
  supportConfirmed,
} from './helpers.js';

let app: INestApplication;
let server: unknown;
let db: Db;
let closeDb: () => Promise<void>;
type Inst = DemoInstitution & { categoryId: string };
let instA: Inst;
let instB: Inst;

async function newInstitution(tag: string): Promise<Inst> {
  const institutionId = randomUUID();
  const slug = `cont-cetatean-${tag}-${Date.now()}`;
  await db.insert(schema.institutions).values({ id: institutionId, slug, name: `Primăria ${tag}` });
  const [c] = await db
    .insert(schema.categories)
    .values({ institutionId, name: 'Iluminat', slaHours: 240 })
    .returning({ id: schema.categories.id });
  return { institutionId, slug, categoryId: c!.id } as unknown as Inst;
}

beforeAll(async () => {
  ({ app, server } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  instA = await newInstitution('a');
  instB = await newInstitution('b');
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);
const PASSWORD = 'o fraza lunga de proba';
const settle = () => new Promise((r) => setTimeout(r, 150));

async function linkToken(to: string, page: string): Promise<string> {
  await settle();
  const m = sentMail(app)
    .lastTo(to)
    ?.text.match(new RegExp(`/cont/${page}/([A-Za-z0-9_-]{43})`));
  expect(m).toBeTruthy();
  return m![1]!;
}

async function account(email = citizenEmail()) {
  await http()
    .post('/citizen/register')
    .send({ name: 'Ana Ionescu', email, password: PASSWORD, altcha: await altchaPayload(server) })
    .expect(202);
  const res = await http()
    .post(`/citizen/verify/${await linkToken(email, 'confirmare')}`)
    .expect(200);
  const raw = res.headers['set-cookie'] as unknown as string[];
  return { email, cookie: raw.find((c) => c.startsWith('csid='))!.split(';')[0]! };
}

function reportReq(i: Inst, address = 'Str. Lalelelor 3') {
  return http()
    .post(`/public/institutions/${i.slug}/reports`)
    .field('categoryId', i.categoryId)
    .field('lat', '45.75')
    .field('lng', '21.23')
    .field('address', address);
}

const history = async (cookie: string) =>
  (await http().get('/citizen/history').set('Cookie', cookie).expect(200)).body as Array<{
    role: string;
    code: string;
    address: string | null;
    registration: string | null;
    institution: { slug: string };
  }>;

describe('sesizările din cont', () => {
  it('trimisă din cont: confirmată pe loc (număr de înregistrare), fără email de confirmare', async () => {
    const { email, cookie } = await account();
    const res = await reportReq(instA)
      .set('Cookie', cookie)
      // Emailul scris în formular nu contează: se folosește emailul contului.
      .field('email', citizenEmail('altcineva'))
      .field('altcha', await altchaPayload(server))
      .expect(201);
    expect(res.body).toMatchObject({ confirmed: true });
    expect(res.body.registration).toMatch(/^Nr\. \d+ \/ /);
    const [row] = await db
      .select()
      .from(schema.reports)
      .where(
        and(
          eq(schema.reports.institutionId, instA.institutionId),
          eq(schema.reports.code, res.body.code),
        ),
      );
    expect(row!.reporterEmail).toBe(email);
    expect(row!.emailConfirmedAt).not.toBeNull();
    expect(sentMail(app).lastTo(email)?.subject).toMatch(/a fost primită/);

    const items = await history(cookie);
    expect(items.map((i) => i.code)).toContain(res.body.code);
  });

  it('din cont, emailul din formular poate lipsi', async () => {
    const { cookie } = await account();
    await reportReq(instA)
      .set('Cookie', cookie)
      .field('altcha', await altchaPayload(server))
      .expect(201);
  });

  it('sesizările trimise înainte de cont (la mai multe primării) apar după confirmarea contului', async () => {
    const email = citizenEmail();
    const a = await sendConfirmed(app, reportReq(instA), email);
    const b = await sendConfirmed(app, reportReq(instB), email);
    const { cookie } = await account(email);
    const items = await history(cookie);
    expect(items.map((i) => i.code).sort()).toEqual([a.body.code, b.body.code].sort());
    expect(new Set(items.map((i) => i.institution.slug))).toEqual(
      new Set([instA.slug, instB.slug]),
    );
    expect(items.every((i) => i.role === 'reporter' && i.address === 'Str. Lalelelor 3')).toBe(
      true,
    );
  });

  it('trimisă fără cont, dar cu emailul unui cont: apare în cont după confirmarea din email', async () => {
    const { email, cookie } = await account();
    const res = await sendConfirmed(app, reportReq(instB), email);
    await settle();
    expect((await history(cookie)).map((i) => i.code)).toContain(res.body.code);
  });

  it('susținerile apar ca „susținute”, fără adresa autorului', async () => {
    const author = await sendConfirmed(app, reportReq(instA, 'Adresa autorului'));
    // Sesizarea trebuie să fie deschisă și vizibilă: o validăm direct în bază.
    await db
      .update(schema.reports)
      .set({ status: 'validated', isPublic: true })
      .where(
        and(
          eq(schema.reports.institutionId, instA.institutionId),
          eq(schema.reports.code, author.body.code),
        ),
      );
    const { email, cookie } = await account();
    await supportConfirmed(
      app,
      http().post(`/public/institutions/${instA.slug}/reports/${author.body.code}/support`),
      email,
    ).then((r) => expect(r.status).toBe(200));
    await settle();
    const item = (await history(cookie)).find((i) => i.code === author.body.code);
    expect(item).toMatchObject({ role: 'supporter', address: null });
  });

  it('fiecare cont își vede doar sesizările lui', async () => {
    const one = await account();
    const two = await account();
    const res = await reportReq(instA)
      .set('Cookie', one.cookie)
      .field('altcha', await altchaPayload(server))
      .expect(201);
    expect((await history(two.cookie)).map((i) => i.code)).not.toContain(res.body.code);
  });

  it('fără cont și fără email: refuzat', async () => {
    const res = await reportReq(instA).field('altcha', await altchaPayload(server));
    expect(res.status).toBe(400);
  });
});
