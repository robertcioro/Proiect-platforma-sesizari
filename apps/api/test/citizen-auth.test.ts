import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { altchaPayload, citizenEmail, ownerDb, sentMail, startApp } from './helpers.js';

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
// Emailurile pleacă în fundal: așteptăm puțin până apar.
const settle = () => new Promise((r) => setTimeout(r, 150));

/** Linkul (token) din ultimul email primit de adresă, pentru pagina dată (ex. „confirmare”). */
async function linkToken(to: string, page: string): Promise<string> {
  await settle();
  const mail = sentMail(app).lastTo(to);
  const m = mail?.text.match(new RegExp(`/cont/${page}/([A-Za-z0-9_-]{43})`));
  expect(m, `email cu /cont/${page}/ către ${to}`).toBeTruthy();
  return m![1]!;
}

function citizenCookie(res: request.Response): string {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const c = raw?.find((v) => v.startsWith('csid='));
  expect(c).toBeTruthy();
  return c!.split(';')[0]!;
}

async function register(email: string, name = 'Ana Test', password = PASSWORD) {
  return http()
    .post('/citizen/register')
    .send({ name, email, password, altcha: await altchaPayload(server) });
}

/** Cont nou, confirmat; întoarce cookie-ul sesiunii. */
async function verifiedAccount(email = citizenEmail()) {
  expect((await register(email)).status).toBe(202);
  const res = await http()
    .post(`/citizen/verify/${await linkToken(email, 'confirmare')}`)
    .expect(200);
  return { email, cookie: citizenCookie(res) };
}

describe('contul de cetățean: creare și confirmare', () => {
  it('contul se activează doar din linkul primit pe email; apoi intră direct', async () => {
    const email = citizenEmail();
    expect((await register(email)).status).toBe(202);
    // Înainte de confirmare nu se poate intra (nici cu parola corectă).
    const early = await http().post('/citizen/login').send({ email, password: PASSWORD });
    expect(early.status).toBe(403);
    expect(early.body.code).toBe('email_not_verified');

    const token = await linkToken(email, 'confirmare');
    const res = await http().post(`/citizen/verify/${token}`).expect(200);
    const me = await http().get('/citizen/me').set('Cookie', citizenCookie(res)).expect(200);
    expect(me.body).toMatchObject({ name: 'Ana Test', email });
    // Linkul nu se poate folosi a doua oară.
    await http().post(`/citizen/verify/${token}`).expect(400);
  });

  it('răspuns identic pentru o adresă care are deja cont; parola contului nu se schimbă', async () => {
    const { email } = await verifiedAccount();
    expect((await register(email, 'Altcineva', 'alta parola foarte lunga')).status).toBe(202);
    await settle();
    expect(sentMail(app).lastTo(email)?.subject).toMatch(/Ai deja un cont/);
    await http().post('/citizen/login').send({ email, password: PASSWORD }).expect(200);
    await http()
      .post('/citizen/login')
      .send({ email, password: 'alta parola foarte lunga' })
      .expect(401);
  });

  it('parola slabă e refuzată (sub 10 caractere, comună, cu numele)', async () => {
    for (const password of ['scurta1', 'password123', 'Ana Test 2026 abc']) {
      const res = await register(citizenEmail(), 'Ana Test', password);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('weak_password');
    }
  });

  it('fără anti-spam sau cu câmpul ascuns completat: refuzat', async () => {
    await http()
      .post('/citizen/register')
      .send({ name: 'Robot', email: citizenEmail(), password: PASSWORD, altcha: 'x' })
      .expect(400);
    const res = await http()
      .post('/citizen/register')
      .send({
        name: 'Robot',
        email: citizenEmail(),
        password: PASSWORD,
        altcha: await altchaPayload(server),
        website: 'spam',
      });
    expect(res.status).toBe(400);
  });
});

describe('contul de cetățean: intrare', () => {
  it('cu parola; blocare temporară după 5 încercări greșite (mesaj identic)', async () => {
    const { email } = await verifiedAccount();
    for (let i = 0; i < 5; i++) {
      const r = await http().post('/citizen/login').send({ email, password: 'gresit gresit' });
      expect(r.status).toBe(401);
      expect(r.body.code).toBe('invalid_credentials');
    }
    // Blocat: nici parola corectă nu merge acum, cu același mesaj.
    const locked = await http().post('/citizen/login').send({ email, password: PASSWORD });
    expect(locked.status).toBe(401);
    expect(locked.body.code).toBe('invalid_credentials');
  });

  it('email inexistent: același mesaj ca parola greșită', async () => {
    const r = await http()
      .post('/citizen/login')
      .send({ email: citizenEmail(), password: PASSWORD });
    expect(r.status).toBe(401);
    expect(r.body.code).toBe('invalid_credentials');
  });

  it('cu link pe email: o singură dată; pentru adrese fără cont nu pleacă nimic', async () => {
    const { email } = await verifiedAccount();
    await http()
      .post('/citizen/login-link')
      .send({ email, altcha: await altchaPayload(server) })
      .expect(202);
    const token = await linkToken(email, 'intrare');
    const res = await http().post(`/citizen/login-link/${token}`).expect(200);
    await http().get('/citizen/me').set('Cookie', citizenCookie(res)).expect(200);
    await http().post(`/citizen/login-link/${token}`).expect(400);

    const stranger = citizenEmail();
    await http()
      .post('/citizen/login-link')
      .send({ email: stranger, altcha: await altchaPayload(server) })
      .expect(202);
    await settle();
    expect(sentMail(app).lastTo(stranger)).toBeUndefined();
  });

  it('cel mult 3 linkuri pe oră pentru același cont', async () => {
    const { email } = await verifiedAccount();
    const before = sentMail(app).sent.filter((m) => m.to === email).length;
    for (let i = 0; i < 5; i++) {
      await http()
        .post('/citizen/login-link')
        .send({ email, altcha: await altchaPayload(server) })
        .expect(202);
      await settle();
    }
    const after = sentMail(app).sent.filter((m) => m.to === email).length;
    expect(after - before).toBe(3);
  });

  it('ieșirea închide sesiunea', async () => {
    const { cookie } = await verifiedAccount();
    await http().post('/citizen/logout').set('Cookie', cookie).expect(204);
    await http().get('/citizen/me').set('Cookie', cookie).expect(401);
  });

  it('sesiunea de cetățean nu deschide panoul personalului, și nici invers', async () => {
    const { cookie } = await verifiedAccount();
    await http().get('/auth/me').set('Cookie', cookie).expect(401);
    const asStaff = cookie.replace(/^csid=/, 'sid=');
    await http().get('/auth/me').set('Cookie', asStaff).expect(401);
    await http().get('/citizen/me').set('Cookie', asStaff).expect(401);
  });

  it('modificările din cont cer originea portalului', async () => {
    const { cookie } = await verifiedAccount();
    await http()
      .patch('/citizen/me')
      .set('Cookie', cookie)
      .set('Origin', 'https://atacator.example')
      .send({ name: 'Pirat' })
      .expect(403);
    await http().patch('/citizen/me').set('Cookie', cookie).send({ name: 'Ana Nouă' }).expect(204);
    const me = await http().get('/citizen/me').set('Cookie', cookie).expect(200);
    expect(me.body.name).toBe('Ana Nouă');
  });
});

describe('contul de cetățean: parola', () => {
  it('„Am uitat parola”: parola nouă închide sesiunile vechi și anunță pe email', async () => {
    const { email, cookie: old } = await verifiedAccount();
    await http()
      .post('/citizen/password-reset')
      .send({ email, altcha: await altchaPayload(server) })
      .expect(202);
    const token = await linkToken(email, 'parola-noua');
    // Parola slabă e refuzată, iar linkul rămâne bun.
    await http().post(`/citizen/password-reset/${token}`).send({ password: 'scurta' }).expect(400);
    const res = await http()
      .post(`/citizen/password-reset/${token}`)
      .send({ password: 'parola noua si lunga' })
      .expect(200);
    await http().get('/citizen/me').set('Cookie', citizenCookie(res)).expect(200);
    await http().get('/citizen/me').set('Cookie', old).expect(401);
    await settle();
    expect(sentMail(app).lastTo(email)?.subject).toMatch(/a fost schimbată/);
    await http()
      .post('/citizen/login')
      .send({ email, password: 'parola noua si lunga' })
      .expect(200);
  });

  it('„Am uitat parola” confirmă și un cont neconfirmat (linkul dovedește adresa)', async () => {
    const email = citizenEmail();
    expect((await register(email)).status).toBe(202);
    await http()
      .post('/citizen/password-reset')
      .send({ email, altcha: await altchaPayload(server) })
      .expect(202);
    const token = await linkToken(email, 'parola-noua');
    await http()
      .post(`/citizen/password-reset/${token}`)
      .send({ password: 'parola noua si lunga' })
      .expect(200);
    const [acc] = await db
      .select()
      .from(schema.citizenAccounts)
      .where(sql`lower(${schema.citizenAccounts.email}) = ${email}`);
    expect(acc!.emailVerifiedAt).not.toBeNull();
  });

  it('schimbarea parolei din cont cere parola actuală și închide celelalte sesiuni', async () => {
    const { email, cookie } = await verifiedAccount();
    const other = citizenCookie(
      await http().post('/citizen/login').send({ email, password: PASSWORD }).expect(200),
    );
    await http()
      .post('/citizen/password')
      .set('Cookie', cookie)
      .send({ currentPassword: 'gresit gresit', newPassword: 'parola noua si lunga' })
      .expect(400);
    await http()
      .post('/citizen/password')
      .set('Cookie', cookie)
      .send({ currentPassword: PASSWORD, newPassword: 'parola noua si lunga' })
      .expect(204);
    await http().get('/citizen/me').set('Cookie', cookie).expect(200);
    await http().get('/citizen/me').set('Cookie', other).expect(401);
  });

  it('în bază: doar hash-ul parolei și al linkurilor', async () => {
    const { email } = await verifiedAccount();
    const [acc] = await db
      .select()
      .from(schema.citizenAccounts)
      .where(eq(schema.citizenAccounts.email, email));
    expect(acc!.passwordHash).toMatch(/^\$argon2id\$/);
    const tokens = await db
      .select()
      .from(schema.citizenTokens)
      .where(eq(schema.citizenTokens.accountId, acc!.id));
    expect(tokens.every((t) => /^[0-9a-f]{64}$/.test(t.tokenHash))).toBe(true);
  });
});
