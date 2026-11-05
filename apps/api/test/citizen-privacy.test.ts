import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { and, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CitizenAuthService } from '../src/citizen/citizen-auth.service.js';
import {
  altchaPayload,
  citizenEmail,
  DEMO,
  ownerDb,
  sendConfirmed,
  sentMail,
  startApp,
} from './helpers.js';

let app: INestApplication;
let server: unknown;
let db: Db;
let closeDb: () => Promise<void>;

beforeAll(async () => {
  ({ app, server } = await startApp());
  ({ db, close: closeDb } = ownerDb());
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);
const PASSWORD = 'o fraza lunga de proba';
const settle = () => new Promise((r) => setTimeout(r, 150));
const accountOf = async (email: string) =>
  (
    await db
      .select()
      .from(schema.citizenAccounts)
      .where(sql`lower(${schema.citizenAccounts.email}) = ${email}`)
  )[0];

async function account(email = citizenEmail()) {
  await http()
    .post('/citizen/register')
    .send({ name: 'Ana Ionescu', email, password: PASSWORD, altcha: await altchaPayload(server) })
    .expect(202);
  await settle();
  const token = sentMail(app)
    .lastTo(email)!
    .text.match(/\/cont\/confirmare\/([A-Za-z0-9_-]{43})/)![1]!;
  const res = await http().post(`/citizen/verify/${token}`).expect(200);
  const raw = res.headers['set-cookie'] as unknown as string[];
  return { email, cookie: raw.find((c) => c.startsWith('csid='))!.split(';')[0]! };
}

const reportReq = () =>
  http()
    .post(`/public/institutions/${DEMO.north.slug}/reports`)
    .field('categoryId', DEMO.north.categoryId)
    .field('lat', '45.75')
    .field('lng', '21.23');

describe('contul de cetățean: datele personale', () => {
  it('„Descarcă datele mele”: contul și sesizările, fără parolă', async () => {
    const email = citizenEmail();
    await sendConfirmed(app, reportReq(), email);
    const { cookie } = await account(email);
    const res = await http().get('/citizen/export').set('Cookie', cookie).expect(200);
    expect(res.headers['content-disposition']).toMatch(/attachment/);
    expect(res.body.account).toMatchObject({ email, name: 'Ana Ionescu' });
    expect(res.body.reports).toHaveLength(1);
    expect(JSON.stringify(res.body)).not.toMatch(/argon2|password/i);
  });

  it('„Șterge contul”: cere parola; sesizările rămân la primărie, fără legătura cu contul', async () => {
    const email = citizenEmail();
    const sent = await sendConfirmed(app, reportReq(), email);
    const { cookie } = await account(email);
    await http()
      .post('/citizen/delete')
      .set('Cookie', cookie)
      .send({ password: 'gresit gresit' })
      .expect(400);
    await http()
      .post('/citizen/delete')
      .set('Cookie', cookie)
      .send({ password: PASSWORD })
      .expect(204);
    expect(await accountOf(email)).toBeUndefined();
    await http().get('/citizen/me').set('Cookie', cookie).expect(401);
    const [r] = await db
      .select()
      .from(schema.reports)
      .where(
        and(
          eq(schema.reports.institutionId, DEMO.north.institutionId),
          eq(schema.reports.code, sent.body.code),
        ),
      );
    expect(r!.citizenAccountId).toBeNull();
    expect(r!.reporterEmail).toBe(email);
    await settle();
    expect(sentMail(app).lastTo(email)?.subject).toMatch(/a fost șters/);
  });

  it('ștergerea automată: neconfirmate după 7 zile; nefolosite 2 ani, după avertizare', async () => {
    const service = app.get(CitizenAuthService);
    // Neconfirmat, de 8 zile.
    const stale = citizenEmail();
    await http()
      .post('/citizen/register')
      .send({
        name: 'Ana Ionescu',
        email: stale,
        password: PASSWORD,
        altcha: await altchaPayload(server),
      })
      .expect(202);
    await db
      .update(schema.citizenAccounts)
      .set({ createdAt: sql`now() - interval '8 days'` })
      .where(eq(schema.citizenAccounts.email, stale));
    // Confirmat, nefolosit de 23,5 luni: primește avertizarea, dar nu se șterge încă.
    const { email: old } = await account();
    await db
      .update(schema.citizenAccounts)
      .set({ lastActiveAt: sql`now() - interval '23 months' - interval '15 days'` })
      .where(eq(schema.citizenAccounts.email, old));

    await service.cleanupAccounts();
    expect(await accountOf(stale)).toBeUndefined();
    const warned = await accountOf(old);
    expect(warned!.deletionWarnedAt).not.toBeNull();
    expect(sentMail(app).lastTo(old)?.subject).toMatch(/va fi șters/);

    // A doua rulare, imediat: nu se trimite a doua avertizare și nu se șterge.
    const mails = sentMail(app).sent.length;
    await service.cleanupAccounts();
    expect(await accountOf(old)).toBeDefined();
    expect(sentMail(app).sent.length).toBe(mails);

    // După o lună fără intrare: șters.
    await db
      .update(schema.citizenAccounts)
      .set({
        lastActiveAt: sql`now() - interval '25 months'`,
        deletionWarnedAt: sql`now() - interval '31 days'`,
      })
      .where(eq(schema.citizenAccounts.email, old));
    await service.cleanupAccounts();
    expect(await accountOf(old)).toBeUndefined();
  });

  it('intrarea în cont anulează avertizarea', async () => {
    const { email } = await account();
    await db
      .update(schema.citizenAccounts)
      .set({ deletionWarnedAt: new Date() })
      .where(eq(schema.citizenAccounts.email, email));
    await http().post('/citizen/login').send({ email, password: PASSWORD }).expect(200);
    expect((await accountOf(email))!.deletionWarnedAt).toBeNull();
  });
});
