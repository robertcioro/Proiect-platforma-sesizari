import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import {
  createUser,
  DEMO,
  loginFully,
  ownerDb,
  startApp,
  TEST_PASSWORD,
  totpCode,
  type TestUser,
} from './helpers.js';

const PLATFORM = {
  institutionId: PLATFORM_INSTITUTION_ID,
  slug: 'platforma',
} as unknown as DemoInstitution;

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

/** Face ca ultima confirmare a identității să pară veche (peste 5 minute). */
async function makeReauthStale(user: TestUser) {
  await db
    .update(schema.sessions)
    .set({ reauthAt: sql`now() - interval '10 minutes'` })
    .where(eq(schema.sessions.userId, user.id));
}

/** O cheie salvată direct în bază (doar ca să existe; nu se poate folosi la semnare). */
async function addStoredPasskey(user: TestUser, institutionId: string, name = 'Cheie test') {
  const [row] = await db
    .insert(schema.userPasskeys)
    .values({
      institutionId,
      userId: user.id,
      credentialId: randomBytes(16).toString('base64url'),
      publicKey: randomBytes(32).toString('base64url'),
      counter: 0,
      name,
    })
    .returning({ id: schema.userPasskeys.id, credentialId: schema.userPasskeys.credentialId });
  return row!;
}

describe('reconfirmarea identității pentru acțiunile periculoase', () => {
  it('imediat după intrare, acțiunea merge; după 5 minute cere din nou codul', async () => {
    const user = await createUser(db, config, { role: 'admin', withTotp: true });
    const agent = await loginFully(server, user);
    await agent.post('/auth/passkeys/options').expect(200);

    await makeReauthStale(user);
    const refused = await agent.post('/auth/passkeys/options').expect(403);
    expect(refused.body).toMatchObject({ code: 'reauth_required', methods: ['totp'] });
  });

  it('după codul de 6 cifre, acțiunea merge din nou (și apare în jurnal)', async () => {
    const user = await createUser(db, config, { role: 'admin', withTotp: true });
    const agent = await loginFully(server, user);
    await makeReauthStale(user);
    await agent.post('/auth/passkeys/options').expect(403);

    // Codul folosit la intrare nu mai merge (o singură folosire); următorul cod da.
    await agent
      .post('/auth/reauth')
      .send({ code: totpCode(user.totpSecret!) })
      .expect(401);
    await agent
      .post('/auth/reauth')
      .send({ code: totpCode(user.totpSecret!, 30) })
      .expect(204);
    await agent.post('/auth/passkeys/options').expect(200);

    const audit = await db
      .select({ metadata: schema.auditLog.metadata })
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.actorUserId, user.id), eq(schema.auditLog.action, 'auth.reauth')),
      );
    expect(audit).toEqual([{ metadata: { method: 'totp' } }]);
  });

  it('un cod greșit nu deblochează acțiunea', async () => {
    const user = await createUser(db, config, { role: 'admin', withTotp: true });
    const agent = await loginFully(server, user);
    await makeReauthStale(user);
    await agent.post('/auth/reauth').send({ code: '000000' }).expect(401);
    await agent.post('/auth/passkeys/options').expect(403);
  });

  it('protejează și rutele de administrare (ex. modificarea unui cont)', async () => {
    const admin = await createUser(db, config, { role: 'admin', withTotp: true });
    const other = await createUser(db, config, { role: 'operator', withTotp: true });
    const agent = await loginFully(server, admin);
    await makeReauthStale(admin);
    const res = await agent.patch(`/admin/users/${other.id}`).send({ isActive: false }).expect(403);
    expect(res.body.code).toBe('reauth_required');
  });
});

describe('cheile de securitate (passkeys)', () => {
  it('opțiunile de adăugare: domeniul corect, verificarea persoanei, fără cheile deja puse', async () => {
    const user = await createUser(db, config, { role: 'operator', withTotp: true });
    const agent = await loginFully(server, user);
    const existing = await addStoredPasskey(user, DEMO.north.institutionId);
    const options = (await agent.post('/auth/passkeys/options').expect(200)).body;
    expect(options.rp.id).toBe(config.webauthn.rpId);
    expect(options.user.name).toBe(user.email);
    expect(options.authenticatorSelection.userVerification).toBe('required');
    expect(options.excludeCredentials.map((c: { id: string }) => c.id)).toEqual([
      existing.credentialId,
    ]);
  });

  it('un răspuns fals la adăugare este refuzat; provocarea nu se poate refolosi', async () => {
    const user = await createUser(db, config, { role: 'operator', withTotp: true });
    const agent = await loginFully(server, user);
    await agent.post('/auth/passkeys/options').expect(200);
    const fake = { id: 'abc', rawId: 'abc', type: 'public-key', response: {} };
    const res = await agent
      .post('/auth/passkeys')
      .send({ name: 'Fals', response: fake })
      .expect(400);
    expect(res.body.code).toBe('invalid_passkey');
    const [s] = await db
      .select({ c: schema.sessions.webauthnChallenge })
      .from(schema.sessions)
      .where(
        and(
          eq(schema.sessions.userId, user.id),
          eq(schema.sessions.state, 'active'),
          isNull(schema.sessions.revokedAt),
        ),
      );
    expect(s!.c).toBeNull();
    // A doua încercare cu aceeași provocare: refuzată (nu mai există).
    await agent.post('/auth/passkeys').send({ name: 'Fals', response: fake }).expect(400);
    expect((await agent.get('/auth/passkeys').expect(200)).body).toEqual([]);
  });

  it('lista arată doar cheile proprii; cheia altcuiva nu se poate șterge', async () => {
    const a = await createUser(db, config, { role: 'operator', withTotp: true });
    const b = await createUser(db, config, { institution: DEMO.south, withTotp: true });
    const mine = await addStoredPasskey(a, DEMO.north.institutionId, 'Telefonul meu');
    const theirs = await addStoredPasskey(b, DEMO.south.institutionId);
    const agent = await loginFully(server, a);
    const list = (await agent.get('/auth/passkeys').expect(200)).body;
    expect(list.map((k: { name: string }) => k.name)).toEqual(['Telefonul meu']);
    await agent.delete(`/auth/passkeys/${theirs.id}`).expect(404);
    await agent.delete(`/auth/passkeys/${mine.id}`).expect(204);
    expect((await agent.get('/auth/passkeys').expect(200)).body).toEqual([]);
  });

  it('la intrare: cu cheie, se poate cere provocarea; un răspuns fals e refuzat', async () => {
    const user = await createUser(db, config, { role: 'operator', withTotp: true });
    const key = await addStoredPasskey(user, DEMO.north.institutionId);
    const agent = request.agent(server as never);
    await agent
      .post('/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD })
      .expect(200);
    const options = (await agent.post('/auth/2fa/passkey/options').expect(200)).body;
    expect(options.allowCredentials.map((c: { id: string }) => c.id)).toEqual([key.credentialId]);
    const res = await agent
      .post('/auth/2fa/passkey')
      .send({ response: { id: key.credentialId, type: 'public-key', response: {} } })
      .expect(401);
    expect(res.body.code).toBe('invalid_passkey');
    // Codul de 6 cifre rămâne valabil pentru personalul instituțiilor.
    await agent
      .post('/auth/2fa/verify')
      .send({ code: totpCode(user.totpSecret!) })
      .expect(200, { state: 'active' });
  });

  it('fără nicio cheie, nu există provocare de intrare cu cheie', async () => {
    const user = await createUser(db, config, { role: 'operator', withTotp: true });
    const agent = request.agent(server as never);
    await agent
      .post('/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD })
      .expect(200);
    const res = await agent.post('/auth/2fa/passkey/options').expect(404);
    expect(res.body.code).toBe('no_passkey');
  });
});

describe('proprietarul platformei și cheia de securitate', () => {
  it('fără cheie: contul arată că cheia este obligatorie', async () => {
    const owner = await createUser(db, config, {
      institution: PLATFORM,
      role: 'super_admin',
      withTotp: true,
    });
    const agent = await loginFully(server, owner);
    const me = (await agent.get('/auth/me').expect(200)).body;
    expect(me.security).toEqual({ passkeys: 0, passkeyRequired: true });
  });

  it('cu cheie: codul de 6 cifre nu mai este acceptat, nici la intrare, nici la reconfirmare', async () => {
    const owner = await createUser(db, config, {
      institution: PLATFORM,
      role: 'super_admin',
      withTotp: true,
    });
    const agent = await loginFully(server, owner);
    await addStoredPasskey(owner, PLATFORM.institutionId);
    expect((await agent.get('/auth/me').expect(200)).body.security).toEqual({
      passkeys: 1,
      passkeyRequired: false,
    });

    await makeReauthStale(owner);
    const refused = await agent.post('/auth/passkeys/options').expect(403);
    expect(refused.body.methods).toEqual(['passkey']);
    const totp = await agent
      .post('/auth/reauth')
      .send({ code: totpCode(owner.totpSecret!, 30) })
      .expect(401);
    expect(totp.body.code).toBe('passkey_required');

    const fresh = request.agent(server as never);
    await fresh
      .post('/auth/login')
      .send({ email: owner.email, password: TEST_PASSWORD })
      .expect(200);
    const login = await fresh
      .post('/auth/2fa/verify')
      .send({ code: totpCode(owner.totpSecret!, 60) })
      .expect(401);
    expect(login.body.code).toBe('passkey_required');
  });

  it('nu își poate șterge ultima cheie', async () => {
    const owner = await createUser(db, config, {
      institution: PLATFORM,
      role: 'super_admin',
      withTotp: true,
    });
    const agent = await loginFully(server, owner);
    const only = await addStoredPasskey(owner, PLATFORM.institutionId);
    const res = await agent.delete(`/auth/passkeys/${only.id}`).expect(409);
    expect(res.body.code).toBe('last_passkey');
  });
});
