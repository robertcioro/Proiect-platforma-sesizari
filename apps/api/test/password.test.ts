import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { and, eq } from 'drizzle-orm';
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
} from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;

const NEW_PASSWORD = 'cal alb pe dealul de la Recaș, 2026';

beforeAll(async () => {
  ({ app, server, config } = await startApp({ STAFF_BASE_URL: 'http://panou.test' }));
  ({ db, close: closeDb } = ownerDb());
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);

/** Emailul de resetare pleacă în fundal: așteptăm să apară. */
async function waitForMail(to: string, subjectPart: string, timeoutMs = 3000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const m = sentMail(app).sent.filter((x) => x.to === to && x.subject.includes(subjectPart));
    if (m.length > 0) return m.at(-1)!;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Niciun email „${subjectPart}” pentru ${to}`);
}
const mailsTo = (to: string, subjectPart: string) =>
  sentMail(app).sent.filter((x) => x.to === to && x.subject.includes(subjectPart)).length;
const settle = () => new Promise((r) => setTimeout(r, 300));

describe('„Am uitat parola”', () => {
  it('link pe email (o oră, o singură dată); parola nouă închide sesiunile; anunț pe email', async () => {
    const user = await createUser(db, config, { withTotp: true });
    const oldSession = await loginFully(server, user);

    await http().post('/auth/password-reset').send({ email: user.email }).expect(202, {
      status: 'accepted',
    });
    const mail = await waitForMail(user.email, 'Parolă nouă');
    const token = mail.text.match(/http:\/\/panou\.test\/parola-noua\/([A-Za-z0-9_-]{43})/)![1]!;

    const [inv] = await db
      .select()
      .from(schema.userInvitations)
      .where(
        and(
          eq(schema.userInvitations.userId, user.id),
          eq(schema.userInvitations.purpose, 'reset'),
        ),
      );
    const minutes = (inv!.expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(58);
    expect(minutes).toBeLessThanOrEqual(60);

    expect((await http().get(`/auth/invitations/${token}`).expect(200)).body).toMatchObject({
      email: user.email,
      purpose: 'reset',
    });
    await http().post(`/auth/invitations/${token}`).send({ password: 'password123!' }).expect(400);
    await http().post(`/auth/invitations/${token}`).send({ password: NEW_PASSWORD }).expect(200);

    await oldSession.get('/auth/me').expect(401);
    await http().post(`/auth/invitations/${token}`).send({ password: NEW_PASSWORD }).expect(404);
    await http()
      .post('/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD })
      .expect(401);
    await http()
      .post('/auth/login')
      .send({ email: user.email, password: NEW_PASSWORD })
      .expect(200, { state: 'mfa_required' });
    expect(sentMail(app).lastTo(user.email)!.subject).toContain('a fost schimbată');

    const actions = (
      await db
        .select({ action: schema.auditLog.action })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.entityId, user.id))
    ).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining(['user.password_reset_requested', 'user.password_reset']),
    );
  });

  it('același răspuns pentru emailuri necunoscute, conturi dezactivate și contul de suport', async () => {
    await http()
      .post('/auth/password-reset')
      .send({ email: 'nu-exista@example.test' })
      .expect(202, { status: 'accepted' });

    const inactive = await createUser(db, config, { isActive: false });
    await http().post('/auth/password-reset').send({ email: inactive.email }).expect(202);

    const [support] = await db
      .insert(schema.users)
      .values({
        institutionId: DEMO.south.institutionId,
        role: 'admin',
        isSupport: true,
        name: 'Suport platformă',
        email: `suport-${Date.now()}@platforma.invalid`,
      })
      .returning();
    await http().post('/auth/password-reset').send({ email: support!.email }).expect(202);

    await settle();
    expect(mailsTo('nu-exista@example.test', 'Parolă nouă')).toBe(0);
    expect(mailsTo(inactive.email, 'Parolă nouă')).toBe(0);
    expect(mailsTo(support!.email, 'Parolă nouă')).toBe(0);
  });

  it('cel mult 3 linkuri pe oră pentru un cont; un link expirat nu mai merge', async () => {
    const user = await createUser(db, config);
    for (let i = 0; i < 5; i++) {
      await http().post('/auth/password-reset').send({ email: user.email }).expect(202);
      await settle();
    }
    expect(mailsTo(user.email, 'Parolă nouă')).toBe(3);

    const token = sentMail(app)
      .lastTo(user.email)!
      .text.match(/\/parola-noua\/([A-Za-z0-9_-]{43})/)![1]!;
    await db
      .update(schema.userInvitations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.userInvitations.userId, user.id));
    await http().get(`/auth/invitations/${token}`).expect(404);
  });
});

describe('„Schimbă parola”', () => {
  it('cere parola actuală, respectă regulile, închide celelalte sesiuni și anunță pe email', async () => {
    const user = await createUser(db, config, { withTotp: true });
    const here = await loginFully(server, user);
    // A doua sesiune (alt dispozitiv). Același cod 2FA nu se poate refolosi: îl „resetăm”.
    await db
      .update(schema.users)
      .set({ totpLastUsedStep: null })
      .where(eq(schema.users.id, user.id));
    const other = await loginFully(server, user);

    const change = (currentPassword: string, newPassword: string) =>
      here.post('/auth/password').send({ currentPassword, newPassword });
    expect((await change('gresita', NEW_PASSWORD).expect(400)).body.code).toBe('wrong_password');
    expect((await change(TEST_PASSWORD, 'scurta').expect(400)).body.code).toMatch(/^password_/);
    expect((await change(TEST_PASSWORD, TEST_PASSWORD).expect(400)).body.code).toBe(
      'password_same',
    );

    await change(TEST_PASSWORD, NEW_PASSWORD).expect(200, { status: 'changed' });
    await here.get('/auth/me').expect(200);
    await other.get('/auth/me').expect(401);
    expect(sentMail(app).lastTo(user.email)!.subject).toContain('a fost schimbată');
    await http()
      .post('/auth/login')
      .send({ email: user.email, password: NEW_PASSWORD })
      .expect(200, { state: 'mfa_required' });
  });

  it('fără autentificare → 401; în modul suport nu există parolă de schimbat', async () => {
    await http()
      .post('/auth/password')
      .send({ currentPassword: 'x', newPassword: NEW_PASSWORD })
      .expect(401);
    const owner = await loginFully(
      server,
      await createUser(db, config, {
        institution: {
          institutionId: PLATFORM_INSTITUTION_ID,
          slug: 'platforma',
        } as unknown as DemoInstitution,
        role: 'super_admin',
        withTotp: true,
      }),
    );
    await owner
      .post(`/platform/institutions/${DEMO.north.institutionId}/support`)
      .send({ reason: 'Test: schimbarea parolei în modul suport.' })
      .expect(200);
    const res = await owner
      .post('/auth/password')
      .send({ currentPassword: 'x', newPassword: NEW_PASSWORD })
      .expect(409);
    expect(res.body.code).toBe('support_account');
    await owner.post('/support/exit').expect(200);
  });
});
