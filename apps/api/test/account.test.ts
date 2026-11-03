import type { INestApplication } from '@nestjs/common';
import { createDb, schema, withTenant, type Db } from '@sesizo/db';
import { testDatabaseUrls, type DemoInstitution } from '@sesizo/db/testing';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import {
  createUser,
  DEMO,
  loginFully,
  ownerDb,
  sentMail,
  startApp,
  TEST_PASSWORD,
  totpCode,
  type TestUser,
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
const newAddress = () => `nou-${randomUUID()}@exemplu.test`;
const auditOf = (userId: string, action: string) =>
  db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entityId, userId), eq(schema.auditLog.action, action)));

/** Linkul de confirmare din emailul trimis pe adresa nouă. */
function confirmToken(to: string): string {
  const mail = sentMail(app).lastTo(to);
  expect(mail?.subject).toMatch(/Confirmă adresa nouă de email/);
  return mail!.text.match(/\/confirma-email\/([A-Za-z0-9_-]{43})/)![1]!;
}

async function person(
  role: 'operator' | 'admin' = 'operator',
  institution: DemoInstitution = DEMO.north,
) {
  const user = await createUser(db, config, { role, institution, withTotp: true });
  return { user, agent: await loginFully(server, user) };
}

describe('„Contul meu”: numele și telefonul', () => {
  it('persoana își schimbă numele și telefonul (opțional); apar în cont și în jurnal', async () => {
    const { user, agent } = await person();
    await agent
      .patch('/auth/account')
      .send({ name: 'Maria Popescu', phone: '+40 712 345 678' })
      .expect(200);
    const me = (await agent.get('/auth/me').expect(200)).body;
    expect(me).toMatchObject({ name: 'Maria Popescu', phone: '+40 712 345 678' });
    // Telefonul se poate șterge (câmp gol).
    await agent.patch('/auth/account').send({ phone: '' }).expect(200);
    expect((await agent.get('/auth/me').expect(200)).body.phone).toBeNull();
    expect(await auditOf(user.id, 'user.profile_updated')).toHaveLength(2);
  });

  it('refuză un nume prea scurt, un telefon greșit, o cerere goală și pe cine nu e autentificat', async () => {
    const { agent } = await person();
    await agent.patch('/auth/account').send({ name: 'M' }).expect(400);
    await agent.patch('/auth/account').send({ phone: 'sună-mă' }).expect(400);
    await agent.patch('/auth/account').send({}).expect(400);
    await http().patch('/auth/account').send({ name: 'Maria' }).expect(401);
  });
});

describe('„Contul meu”: schimbarea emailului', () => {
  it('cu parola: link pe adresa nouă; după confirmare, emailul se schimbă, adresa veche e anunțată', async () => {
    const { user, agent } = await person();
    // Încă o sesiune, pe alt dispozitiv: se va închide la confirmare. (Un cod 2FA nu se poate
    // folosi de două ori, deci al doilea dispozitiv folosește codul următor.)
    const other = request.agent(server as never);
    await other
      .post('/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD })
      .expect(200);
    await other
      .post('/auth/2fa/verify')
      .send({ code: totpCode(user.totpSecret!, 30) })
      .expect(200, { state: 'active' });
    const to = newAddress();

    const res = await agent
      .post('/auth/account/email')
      .send({ newEmail: to.toUpperCase(), password: TEST_PASSWORD })
      .expect(202);
    expect(res.body).toEqual({ status: 'sent', pendingEmail: to });
    // Până la confirmare, contul folosește adresa veche; „Contul meu” arată cererea.
    const before = (await agent.get('/auth/me').expect(200)).body;
    expect(before).toMatchObject({ email: user.email, pendingEmail: to });

    const token = confirmToken(to);
    // Pagina din link (GET) nu schimbă nimic.
    const view = await http().get(`/auth/email-change/${token}`).expect(200);
    expect(view.body).toMatchObject({ newEmail: to });
    expect((await agent.get('/auth/me').expect(200)).body.email).toBe(user.email);

    await http().post(`/auth/email-change/${token}`).expect(200, { status: 'changed', email: to });
    const after = (await agent.get('/auth/me').expect(200)).body;
    expect(after).toMatchObject({ email: to, pendingEmail: null });
    // Dispozitivul care a cerut schimbarea rămâne conectat; celălalt nu.
    await other.get('/auth/me').expect(401);
    // Anunțul pe adresa veche.
    expect(sentMail(app).lastTo(user.email)?.subject).toMatch(/Emailul contului tău .* schimbat/);
    // Linkul nu se mai poate folosi.
    await http().post(`/auth/email-change/${token}`).expect(404);
    await http().get(`/auth/email-change/${token}`).expect(404);
    // Intrarea se face de acum cu adresa nouă.
    await http()
      .post('/auth/login')
      .send({ email: to, password: TEST_PASSWORD })
      .expect(200, { state: 'mfa_required' });
    const logged = await auditOf(user.id, 'user.email_changed');
    expect(logged).toHaveLength(1);
    // În jurnal, adresele apar mascate.
    expect(JSON.stringify(logged[0]!.metadata)).not.toContain(to);
  });

  it('fără parola corectă nu se trimite nimic', async () => {
    const { agent } = await person();
    const to = newAddress();
    const res = await agent
      .post('/auth/account/email')
      .send({ newEmail: to, password: 'parola-gresita-de-tot' })
      .expect(400);
    expect(res.body.code).toBe('wrong_password');
    expect(sentMail(app).lastTo(to)).toBeUndefined();
  });

  it('refuză adresa actuală și o adresă folosită de alt cont (chiar din altă instituție)', async () => {
    const { user, agent } = await person();
    const same = await agent
      .post('/auth/account/email')
      .send({ newEmail: user.email, password: TEST_PASSWORD })
      .expect(400);
    expect(same.body.code).toBe('email_same');
    const elsewhere = await createUser(db, config, { institution: DEMO.south });
    const taken = await agent
      .post('/auth/account/email')
      .send({ newEmail: elsewhere.email, password: TEST_PASSWORD })
      .expect(409);
    expect(taken.body.code).toBe('email_taken');
  });

  it('o cerere nouă o anulează pe cea veche; „Anulează” o oprește de tot', async () => {
    const { agent } = await person();
    const first = newAddress();
    const second = newAddress();
    await agent
      .post('/auth/account/email')
      .send({ newEmail: first, password: TEST_PASSWORD })
      .expect(202);
    const oldToken = confirmToken(first);
    await agent
      .post('/auth/account/email')
      .send({ newEmail: second, password: TEST_PASSWORD })
      .expect(202);
    await http().post(`/auth/email-change/${oldToken}`).expect(404);
    const token = confirmToken(second);
    await agent.post('/auth/account/email/cancel').expect(200);
    expect((await agent.get('/auth/me').expect(200)).body.pendingEmail).toBeNull();
    await http().post(`/auth/email-change/${token}`).expect(404);
  });

  it('linkul expirat nu mai merge; linkul greșit nici atât', async () => {
    const { user, agent } = await person();
    const to = newAddress();
    await agent
      .post('/auth/account/email')
      .send({ newEmail: to, password: TEST_PASSWORD })
      .expect(202);
    const token = confirmToken(to);
    await db
      .update(schema.emailChanges)
      .set({ expiresAt: sql`now() - interval '1 minute'` })
      .where(eq(schema.emailChanges.userId, user.id));
    await http().post(`/auth/email-change/${token}`).expect(404);
    await http()
      .post(`/auth/email-change/${'x'.repeat(43)}`)
      .expect(404);
    await http().post('/auth/email-change/scurt').expect(400);
  });

  it('dacă adresa a fost luată între timp de alt cont, confirmarea e refuzată clar', async () => {
    const { user, agent } = await person();
    const to = newAddress();
    await agent
      .post('/auth/account/email')
      .send({ newEmail: to, password: TEST_PASSWORD })
      .expect(202);
    const token = confirmToken(to);
    await db
      .update(schema.users)
      .set({ email: to })
      .where(eq(schema.users.id, (await createUser(db, config, { institution: DEMO.south })).id));
    const res = await http().post(`/auth/email-change/${token}`).expect(409);
    expect(res.body.code).toBe('email_taken');
    expect((await agent.get('/auth/me').expect(200)).body.email).toBe(user.email);
  });

  it('cererile de schimbare sunt separate pe instituții (RLS)', async () => {
    const { user, agent } = await person('operator', DEMO.south);
    await agent
      .post('/auth/account/email')
      .send({ newEmail: newAddress(), password: TEST_PASSWORD })
      .expect(202);
    // Cu rolul aplicației (fără ocolirea RLS), în contextul altei instituții: nu vede nimic.
    const appDb = createDb(testDatabaseUrls().app, { max: 1 });
    try {
      const seen = await withTenant(appDb.db, DEMO.north.institutionId, (tx) =>
        tx.select().from(schema.emailChanges).where(eq(schema.emailChanges.userId, user.id)),
      );
      expect(seen).toEqual([]);
    } finally {
      await appDb.close();
    }
  });
});

describe('administratorul: corectarea emailului unei invitații', () => {
  async function invite(admin: Awaited<ReturnType<typeof loginFully>>) {
    const email = newAddress();
    const res = await admin
      .post('/admin/users')
      .send({ name: 'Ion Invitat', email, role: 'operator' })
      .expect(201);
    return { id: res.body.id as string, email };
  }

  it('corectează adresa cât contul nu e activat; invitația nouă pleacă pe adresa corectă', async () => {
    const { agent: admin } = await person('admin');
    const { id, email } = await invite(admin);
    const fixed = newAddress();
    await admin.post(`/admin/users/${id}/email`).send({ email: fixed }).expect(200);
    expect(sentMail(app).lastTo(fixed)?.text).toMatch(/\/invitatie\/[A-Za-z0-9_-]{43}/);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, id));
    expect(u!.email).toBe(fixed);
    // Doar invitația nouă mai e valabilă.
    const open = await db
      .select()
      .from(schema.userInvitations)
      .where(
        and(
          eq(schema.userInvitations.userId, id),
          isNull(schema.userInvitations.usedAt),
          isNull(schema.userInvitations.revokedAt),
        ),
      );
    expect(open).toHaveLength(1);
    expect(email).not.toBe(fixed);
    expect(await auditOf(id, 'user.invitation_email_corrected')).toHaveLength(1);
  });

  it('nu poate schimba emailul unui cont activat, al altei instituții sau o adresă luată', async () => {
    const { agent: admin } = await person('admin');
    const active: TestUser = await createUser(db, config, { withTotp: true });
    const locked = await admin
      .post(`/admin/users/${active.id}/email`)
      .send({ email: newAddress() })
      .expect(409);
    expect(locked.body.code).toBe('email_locked');
    const south = await createUser(db, config, { institution: DEMO.south });
    await admin.post(`/admin/users/${south.id}/email`).send({ email: newAddress() }).expect(404);
    const { id } = await invite(admin);
    const taken = await admin
      .post(`/admin/users/${id}/email`)
      .send({ email: active.email })
      .expect(409);
    expect(taken.body.code).toBe('email_taken');
    // Operatorul nu are acces.
    const { agent: operator } = await person('operator');
    await operator.post(`/admin/users/${id}/email`).send({ email: newAddress() }).expect(403);
  });
});
