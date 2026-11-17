import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { and, eq, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetTwoFactor } from '../src/auth/reset-2fa.js';
import type { AppConfig } from '../src/config.js';
import {
  createUser,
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

const PLATFORM = {
  institutionId: PLATFORM_INSTITUTION_ID,
  slug: 'platforma',
} as unknown as DemoInstitution;
const CODE = /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/;

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

/** Activează 2FA ca la prima intrare (cod QR) și întoarce codurile de recuperare primite. */
async function enable(user: TestUser) {
  const agent = request.agent(server as never);
  await agent.post('/auth/login').send({ email: user.email, password: TEST_PASSWORD }).expect(200);
  const setup = await agent.post('/auth/2fa/setup').expect(200);
  const res = await agent
    .post('/auth/2fa/enable')
    .send({ code: totpCode(setup.body.secret) })
    .expect(200);
  return { agent, codes: res.body.recoveryCodes as string[], secret: setup.body.secret as string };
}

/** Parola, apoi un cod de recuperare în locul codului din aplicație. */
async function loginWithCode(user: TestUser, code: string) {
  const agent = request.agent(server as never);
  await agent
    .post('/auth/login')
    .send({ email: user.email, password: TEST_PASSWORD })
    .expect(200, { state: 'mfa_required' });
  return { agent, res: await agent.post('/auth/2fa/recovery').send({ code }) };
}

const stored = (userId: string) =>
  db.select().from(schema.userRecoveryCodes).where(eq(schema.userRecoveryCodes.userId, userId));

describe('codurile de recuperare 2FA', () => {
  it('la activarea 2FA: 10 coduri diferite, arătate o dată; în bază doar amprenta', async () => {
    const user = await createUser(db, config);
    const { codes } = await enable(user);
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(CODE);
    const rows = await stored(user.id);
    expect(rows).toHaveLength(10);
    const hashes = rows.map((r) => r.codeHash).join(' ');
    for (const c of codes) {
      expect(hashes).not.toContain(c);
      expect(hashes).not.toContain(c.replace('-', ''));
    }
  });

  it('intrare cu un cod (litere mici, fără cratimă): merge o singură dată; emailul anunță', async () => {
    const user = await createUser(db, config);
    const { codes } = await enable(user);
    const code = codes[3]!;
    const first = await loginWithCode(user, code.replace('-', '').toLowerCase());
    expect(first.res.status, JSON.stringify(first.res.body)).toBe(200);
    expect(first.res.body).toEqual({ state: 'active', remainingRecoveryCodes: 9 });
    await first.agent.get('/auth/me').expect(200);
    expect((await first.agent.get('/auth/recovery-codes').expect(200)).body).toEqual({
      remaining: 9,
      total: 10,
    });

    // Același cod: refuzat.
    const again = await loginWithCode(user, code);
    expect(again.res.status).toBe(401);
    expect(again.res.body.code).toBe('invalid_code');
    await again.agent.get('/auth/me').expect(401);

    // Pleacă și alerta „Intrare nouă” (dispozitiv nou), în orice ordine: o căutăm pe a noastră.
    const recoveryMail = () =>
      sentMail(app).sent.find(
        (m) => m.to === user.email && m.subject === 'Ai intrat cu un cod de recuperare',
      );
    await expect.poll(() => Boolean(recoveryMail())).toBe(true);
    expect(recoveryMail()!.text).toContain('Mai ai 9 coduri');
    const actions = (
      await db
        .select({ action: schema.auditLog.action, metadata: schema.auditLog.metadata })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.actorUserId, user.id))
    ).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining(['auth.2fa.recovery_used', 'auth.2fa.failed', 'auth.login.success']),
    );
  });

  it('codul altei persoane sau unul greșit: refuzat și numărat la blocare', async () => {
    const a = await createUser(db, config);
    const b = await createUser(db, config);
    const { codes } = await enable(a);
    await enable(b);
    const other = await loginWithCode(b, codes[0]!);
    expect(other.res.status).toBe(401);
    const [session] = await db
      .select({ attempts: schema.sessions.mfaFailedAttempts })
      .from(schema.sessions)
      .where(and(eq(schema.sessions.userId, b.id), eq(schema.sessions.state, 'mfa_required')));
    expect(session!.attempts).toBe(1);
    // Formatul greșit nici nu ajunge la verificare.
    expect((await loginWithCode(b, '12')).res.status).toBe(400);
    // Codul lui A rămâne bun pentru A.
    expect((await loginWithCode(a, codes[0]!)).res.status).toBe(200);
  });

  it('coduri noi: cer confirmarea recentă a identității; cele vechi nu mai merg', async () => {
    const user = await createUser(db, config, { withTotp: true });
    const agent = await loginFully(server, user);
    // Cont activat înainte de coduri: niciunul încă.
    expect((await agent.get('/auth/recovery-codes').expect(200)).body.remaining).toBe(0);
    const first = (await agent.post('/auth/recovery-codes').expect(200)).body.codes as string[];
    expect(first).toHaveLength(10);

    await db
      .update(schema.sessions)
      .set({ reauthAt: sql`now() - interval '10 minutes'` })
      .where(eq(schema.sessions.userId, user.id));
    const refused = await agent.post('/auth/recovery-codes').expect(403);
    expect(refused.body.code).toBe('reauth_required');
    await agent
      .post('/auth/reauth')
      .send({ code: totpCode(user.totpSecret!, 30) })
      .expect(204);
    const second = (await agent.post('/auth/recovery-codes').expect(200)).body.codes as string[];
    expect(second.some((c) => first.includes(c))).toBe(false);
    expect((await loginWithCode(user, first[0]!)).res.status).toBe(401);
    expect((await loginWithCode(user, second[0]!)).res.status).toBe(200);
    await expect
      .poll(() =>
        sentMail(app)
          .sent.filter((m) => m.to === user.email)
          .map((m) => m.subject),
      )
      .toContain('Coduri de recuperare noi');
  });

  it('resetarea 2FA (de admin sau din terminal) șterge codurile', async () => {
    const user = await createUser(db, config);
    const { codes } = await enable(user);
    const admin = await loginFully(
      server,
      await createUser(db, config, { role: 'admin', withTotp: true }),
    );
    await admin.post(`/admin/users/${user.id}/reset-2fa`).expect(200);
    expect(await stored(user.id)).toHaveLength(0);

    const again = await enable(user);
    expect(again.codes.some((c) => codes.includes(c))).toBe(false);
    await resetTwoFactor(db, user.email);
    expect(await stored(user.id)).toHaveLength(0);
  });

  it('proprietarul platformei cu cheie de securitate: codurile nu înlocuiesc cheia', async () => {
    const owner = await createUser(db, config, {
      institution: PLATFORM,
      role: 'super_admin',
    });
    const { codes } = await enable(owner);
    await db.insert(schema.userPasskeys).values({
      institutionId: PLATFORM_INSTITUTION_ID,
      userId: owner.id,
      credentialId: randomBytes(16).toString('base64url'),
      publicKey: randomBytes(32).toString('base64url'),
      counter: 0,
      name: 'Cheie test',
    });
    const res = (await loginWithCode(owner, codes[0]!)).res;
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('passkey_required');
  });
});
