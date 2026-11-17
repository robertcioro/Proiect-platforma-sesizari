import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import {
  createUser,
  DEMO,
  loginFully,
  ownerDb,
  sessionCookie,
  startApp,
  TEST_PASSWORD,
  totpCode,
} from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;

const INVALID = {
  code: 'invalid_credentials',
  message: 'Email sau parolă incorecte, sau contul este blocat temporar după prea multe încercări.',
};

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);

async function userRow(id: string) {
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, id));
  return u!;
}

async function auditActions(userId: string) {
  const rows = await db
    .select({ action: schema.auditLog.action })
    .from(schema.auditLog)
    .where(eq(schema.auditLog.actorUserId, userId));
  return rows.map((r) => r.action);
}

describe('rute publice și protejate', () => {
  it('/health este public', async () => {
    await http().get('/health').expect(200, { status: 'ok' });
  });

  it('o rută protejată fără cookie răspunde 401', async () => {
    const res = await http().get('/auth/me').expect(401);
    expect(res.body.code).toBe('not_authenticated');
  });

  it('un cookie inventat nu funcționează', async () => {
    const res = await http().get('/departments').set('Cookie', 'sid=inventat').expect(401);
    expect(res.body.code).toBe('session_expired');
  });
});

describe('login cu parolă', () => {
  it('email inexistent și parolă greșită dau exact același răspuns', async () => {
    const user = await createUser(db, config);
    const unknown = await http()
      .post('/auth/login')
      .send({ email: 'nimeni@example.test', password: TEST_PASSWORD })
      .expect(401);
    const wrong = await http()
      .post('/auth/login')
      .send({ email: user.email, password: 'gresita' })
      .expect(401);
    expect(unknown.body).toMatchObject(INVALID);
    expect(wrong.body).toMatchObject(INVALID);
  });

  it('date invalide în cerere sunt respinse (400)', async () => {
    await http().post('/auth/login').send({ email: 'nu-e-email', password: '' }).expect(400);
  });

  it('un cont dezactivat nu se poate autentifica', async () => {
    const user = await createUser(db, config, { isActive: false, withTotp: true });
    await http()
      .post('/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD })
      .expect(401);
  });

  it('cookie-ul de sesiune este HttpOnly, SameSite=Strict', async () => {
    const user = await createUser(db, config, { withTotp: true });
    const res = await http()
      .post('/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD })
      .expect(200);
    const cookie = sessionCookie(res);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\//);
  });

  it('parola nu se salvează în clar', async () => {
    const user = await createUser(db, config);
    const row = await userRow(user.id);
    expect(row.passwordHash).toMatch(/^\$argon2id\$/);
    expect(row.passwordHash).not.toContain(TEST_PASSWORD);
  });
});

describe('activarea 2FA (prima autentificare)', () => {
  it('fără 2FA activat, după parolă nu ai acces la nimic până nu îl activezi', async () => {
    const user = await createUser(db, config);
    const agent = request.agent(server as never);
    await agent
      .post('/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD })
      .expect(200, { state: 'mfa_setup_required' });
    await agent.get('/auth/me').expect(401);
    await agent.get('/departments').expect(401);
  });

  it('activare completă: cod QR, cod greșit refuzat, cod corect → sesiune activă', async () => {
    const user = await createUser(db, config);
    const agent = request.agent(server as never);
    await agent
      .post('/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD })
      .expect(200);

    const setup = await agent.post('/auth/2fa/setup').expect(200);
    expect(setup.body.otpauthUri).toContain(`issuer=${encodeURIComponent(config.productName)}`);
    // Secretul se salvează criptat, nu în clar.
    const pending = (await userRow(user.id)).totpPendingSecretEnc;
    expect(pending).toMatch(/^v1\./);
    expect(pending).not.toContain(setup.body.secret);

    await agent.post('/auth/2fa/enable').send({ code: '000000' }).expect(401);
    const res = await agent
      .post('/auth/2fa/enable')
      .send({ code: totpCode(setup.body.secret) })
      .expect(200);
    expect(res.body.state).toBe('active');
    expect(res.body.recoveryCodes).toHaveLength(10);
    expect(sessionCookie(res)).toBeDefined();

    const me = await agent.get('/auth/me').expect(200);
    expect(me.body).toMatchObject({
      id: user.id,
      role: 'operator',
      institution: { id: DEMO.north.institutionId, name: DEMO.north.name },
    });
    expect(me.body).not.toHaveProperty('passwordHash');
    expect(await auditActions(user.id)).toEqual(
      expect.arrayContaining(['auth.2fa.enabled', 'auth.login.success']),
    );
  });
});

describe('login cu 2FA', () => {
  it('fără cod, sesiunea nu are acces; cu cod corect, are', async () => {
    const user = await createUser(db, config, { withTotp: true });
    const agent = request.agent(server as never);
    await agent
      .post('/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD })
      .expect(200, { state: 'mfa_required' });
    const blocked = await agent.get('/departments').expect(401);
    expect(blocked.body.code).toBe('mfa_required');
    await agent
      .post('/auth/2fa/verify')
      .send({ code: totpCode(user.totpSecret!) })
      .expect(200);
    await agent.get('/departments').expect(200);
  });

  it('după 2FA, token-ul provizoriu nu mai funcționează (token nou)', async () => {
    const user = await createUser(db, config, { withTotp: true });
    const login = await http()
      .post('/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD })
      .expect(200);
    const provisional = sessionCookie(login)!.split(';')[0]!;
    await http()
      .post('/auth/2fa/verify')
      .set('Cookie', provisional)
      .send({ code: totpCode(user.totpSecret!) })
      .expect(200);
    await http().get('/auth/me').set('Cookie', provisional).expect(401);
  });

  it('un cod deja folosit nu poate fi refolosit', async () => {
    const user = await createUser(db, config, { withTotp: true });
    const code = totpCode(user.totpSecret!);
    const first = request.agent(server as never);
    await first.post('/auth/login').send({ email: user.email, password: TEST_PASSWORD });
    await first.post('/auth/2fa/verify').send({ code }).expect(200);

    const second = request.agent(server as never);
    await second.post('/auth/login').send({ email: user.email, password: TEST_PASSWORD });
    await second.post('/auth/2fa/verify').send({ code }).expect(401);
  });

  it('o sesiune activă nu poate „sări” înapoi la pașii de 2FA', async () => {
    const user = await createUser(db, config, { withTotp: true });
    const agent = await loginFully(server, user);
    await agent.post('/auth/2fa/setup').expect(401);
  });
});

describe('blocare după încercări greșite', () => {
  it('după 5 parole greșite contul se blochează, chiar și pentru parola corectă', async () => {
    const user = await createUser(db, config, { withTotp: true });
    for (let i = 0; i < config.maxFailedLogins; i++) {
      await http().post('/auth/login').send({ email: user.email, password: 'gresita' }).expect(401);
    }
    const res = await http()
      .post('/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD })
      .expect(401);
    expect(res.body).toMatchObject(INVALID);
    expect((await userRow(user.id)).lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    const actions = await auditActions(user.id);
    expect(actions.filter((a) => a === 'auth.login.failed')).toHaveLength(config.maxFailedLogins);
    expect(actions).toContain('auth.login.blocked');
  });

  it('codurile 2FA greșite contează la blocare și închid sesiunea provizorie', async () => {
    const user = await createUser(db, config, { withTotp: true });
    const agent = request.agent(server as never);
    await agent.post('/auth/login').send({ email: user.email, password: TEST_PASSWORD });
    for (let i = 0; i < config.maxFailedLogins; i++) {
      await agent.post('/auth/2fa/verify').send({ code: '000000' });
    }
    // Sesiunea provizorie a fost închisă...
    await agent
      .post('/auth/2fa/verify')
      .send({ code: totpCode(user.totpSecret!) })
      .expect(401);
    // ...și contul e blocat, deci nici o nouă încercare cu parola corectă nu merge.
    expect((await userRow(user.id)).lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    await http()
      .post('/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD })
      .expect(401);
  });

  it('un login reușit resetează contorul de încercări greșite', async () => {
    const user = await createUser(db, config, { withTotp: true });
    await http().post('/auth/login').send({ email: user.email, password: 'gresita' });
    expect((await userRow(user.id)).failedLoginCount).toBe(1);
    await loginFully(server, user);
    expect((await userRow(user.id)).failedLoginCount).toBe(0);
  });
});

describe('sesiune: logout și inactivitate', () => {
  it('după logout, sesiunea nu mai funcționează', async () => {
    const user = await createUser(db, config, { withTotp: true });
    const agent = await loginFully(server, user);
    await agent.get('/auth/me').expect(200);
    const res = await agent.post('/auth/logout').expect(204);
    expect(sessionCookie(res)).toMatch(/sid=;/);
    await agent.get('/auth/me').expect(401);
    expect(await auditActions(user.id)).toContain('auth.logout');
  });

  it('după prea mult timp de inactivitate, sesiunea expiră', async () => {
    const user = await createUser(db, config, { withTotp: true });
    const agent = await loginFully(server, user);
    await db
      .update(schema.sessions)
      .set({ lastSeenAt: new Date(Date.now() - (config.idleMinutes + 1) * 60_000) })
      .where(and(eq(schema.sessions.userId, user.id), eq(schema.sessions.state, 'active')));
    await agent.get('/auth/me').expect(401);
  });

  it('token-ul de sesiune nu se salvează în clar în baza de date', async () => {
    const user = await createUser(db, config, { withTotp: true });
    const res = await http()
      .post('/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD });
    const token = sessionCookie(res)!.split(';')[0]!.slice('sid='.length);
    const rows = await db
      .select({ tokenHash: schema.sessions.tokenHash })
      .from(schema.sessions)
      .where(eq(schema.sessions.userId, user.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).not.toBe(token);
    expect(rows[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('limită de cereri (rate limiting)', () => {
  it('după prea multe cereri de login de la aceeași adresă, răspunde 429', async () => {
    const limited = await startApp({ LOGIN_RATE_LIMIT_PER_MINUTE: '3' });
    try {
      const body = { email: 'nimeni@example.test', password: 'x' };
      for (let i = 0; i < 3; i++) {
        await request(limited.server as never)
          .post('/auth/login')
          .send(body)
          .expect(401);
      }
      await request(limited.server as never)
        .post('/auth/login')
        .send(body)
        .expect(429);
    } finally {
      await limited.app.close();
    }
  });
});

describe('apărare CSRF (originea cererii)', () => {
  it('o modificare cu sesiune, venită din alt site, e refuzată; din aplicație sau fără Origin trece', async () => {
    const {
      app: a,
      server: s,
      config: c,
    } = await startApp({
      NODE_ENV: 'production',
      COOKIE_SECURE: 'false', // testul folosește HTTP
    });
    const { db: d, close } = ownerDb();
    try {
      const agent = await loginFully(s, await createUser(d, c, { withTotp: true }));
      const res = await agent
        .post('/auth/password')
        .set('Origin', 'https://site-rau.example')
        .send({ currentPassword: 'x', newPassword: 'y' });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('bad_origin');
      // Citirile nu sunt afectate; nici cererile din aplicație sau fără Origin.
      await agent.get('/auth/me').set('Origin', 'https://site-rau.example').expect(200);
      await agent
        .post('/auth/password')
        .set('Origin', new URL(c.staffBaseUrl).origin)
        .send({ currentPassword: 'gresita', newPassword: 'y' })
        .expect(400);
      await agent
        .post('/auth/password')
        .send({ currentPassword: 'gresita', newPassword: 'y' })
        .expect(400);
    } finally {
      await a.close();
      await close();
    }
  });
});
