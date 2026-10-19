import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { and, eq, isNotNull } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { createUser, DEMO, loginFully, ownerDb, startApp } from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;

const PLATFORM = {
  institutionId: PLATFORM_INSTITUTION_ID,
  slug: 'platforma',
} as unknown as DemoInstitution;
const REASON = 'Primăria a cerut ajutor la configurarea categoriilor.';

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);
const ownerAgent = async () =>
  loginFully(
    server,
    await createUser(db, config, { institution: PLATFORM, role: 'super_admin', withTotp: true }),
  );

async function supportUserId(institutionId: string) {
  const [u] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(and(eq(schema.users.institutionId, institutionId), eq(schema.users.isSupport, true)));
  return u?.id;
}

describe('modul suport', () => {
  it('intră ca admin la primărie (cu motiv, max. 60 min), vizibil în jurnalul ei; apoi iese', async () => {
    const owner = await ownerAgent();
    const res = await owner
      .post(`/platform/institutions/${DEMO.north.institutionId}/support`)
      .send({ reason: REASON })
      .expect(200);
    expect(res.body.institution).toBe(DEMO.north.name);
    const until = new Date(res.body.until).getTime();
    expect(until - Date.now()).toBeGreaterThan(59 * 60_000);
    expect(until - Date.now()).toBeLessThanOrEqual(60 * 60_000);
    const cookies = (res.headers['set-cookie'] as unknown as string[]).join('\n');
    expect(cookies).toMatch(/sid=.*HttpOnly.*SameSite=Strict/);
    expect(cookies).toMatch(/psid=.*HttpOnly/);

    // Acum lucrează în panoul primăriei, ca administrator.
    const me = (await owner.get('/auth/me').expect(200)).body;
    expect(me).toMatchObject({
      role: 'admin',
      name: 'Suport platformă',
      institution: { id: DEMO.north.institutionId },
      support: { reason: REASON },
    });
    await owner.get('/reports').expect(200);
    await owner.get('/admin/users').expect(200);
    await owner.get('/platform/institutions').expect(403);

    // Jurnalul primăriei: cine, de ce, până când.
    // (Alte teste pot intra și ele ca suport aici: căutăm intrarea noastră după motiv.)
    const startedRows = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.institutionId, DEMO.north.institutionId),
          eq(schema.auditLog.action, 'support.started'),
        ),
      );
    const started = startedRows.find((r) => (r.metadata as { reason?: string }).reason === REASON);
    expect(started?.metadata).toMatchObject({ reason: REASON, by: expect.stringContaining('@') });

    // Ieșire: sesiunea de suport se închide; revine contul de proprietar.
    await owner.post('/support/exit').expect(200, { status: 'ended' });
    const back = (await owner.get('/auth/me').expect(200)).body;
    expect(back).toMatchObject({ role: 'super_admin', support: null });
    const open = await db
      .select()
      .from(schema.sessions)
      .where(
        and(
          eq(schema.sessions.institutionId, DEMO.north.institutionId),
          isNotNull(schema.sessions.supportBy),
        ),
      );
    expect(open.every((s) => s.revokedAt !== null)).toBe(true);
  });

  it('după 60 de minute sesiunea de suport nu mai e valabilă', async () => {
    const owner = await ownerAgent();
    await owner
      .post(`/platform/institutions/${DEMO.south.institutionId}/support`)
      .send({ reason: REASON })
      .expect(200);
    await owner.get('/auth/me').expect(200);
    await db
      .update(schema.sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(
        and(
          eq(schema.sessions.institutionId, DEMO.south.institutionId),
          isNotNull(schema.sessions.supportBy),
        ),
      );
    await owner.get('/auth/me').expect(401);
  });

  it('refuzuri: fără motiv, instituție suspendată, „Platformă”, alte roluri, ieșire fără suport', async () => {
    const owner = await ownerAgent();
    await owner
      .post(`/platform/institutions/${DEMO.north.institutionId}/support`)
      .send({ reason: 'scurt' })
      .expect(400);
    await owner
      .post(`/platform/institutions/${PLATFORM_INSTITUTION_ID}/support`)
      .send({ reason: REASON })
      .expect(404);

    const slug = `suspendata-${Date.now()}`;
    const { id } = (
      await owner
        .post('/platform/institutions')
        .send({
          name: `Primăria ${slug}`,
          slug,
          map: { lat: 45.65, lng: 25.6, zoom: 13 },
          admin: { name: 'Admin Test', email: `admin-${slug}@example.test` },
        })
        .expect(201)
    ).body as { id: string };
    await owner.post(`/platform/institutions/${id}/suspend`).expect(200);
    const res = await owner
      .post(`/platform/institutions/${id}/support`)
      .send({ reason: REASON })
      .expect(409);
    expect(res.body.code).toBe('suspended');

    const admin = await loginFully(
      server,
      await createUser(db, config, { role: 'admin', withTotp: true }),
    );
    await admin
      .post(`/platform/institutions/${DEMO.south.institutionId}/support`)
      .send({ reason: REASON })
      .expect(403);
    await admin.post('/support/exit').expect(409);
    await http().post('/support/exit').expect(401);
  });

  it('contul de suport: protejat de modificări, fără alocări, fără autentificare cu parolă', async () => {
    const owner = await ownerAgent();
    await owner
      .post(`/platform/institutions/${DEMO.north.institutionId}/support`)
      .send({ reason: REASON })
      .expect(200);
    await owner.post('/support/exit').expect(200);
    const supportId = (await supportUserId(DEMO.north.institutionId))!;
    expect(supportId).toBeDefined();

    const admin = await loginFully(
      server,
      await createUser(db, config, { role: 'admin', withTotp: true }),
    );
    const list = (await admin.get('/admin/users').expect(200)).body;
    expect(list.find((u: { id: string }) => u.id === supportId)).toMatchObject({
      isSupport: true,
      role: 'admin',
    });
    for (const [method, path, body] of [
      ['patch', `/admin/users/${supportId}`, { name: 'Altcineva' }],
      ['post', `/admin/users/${supportId}/resend-invitation`, undefined],
      ['post', `/admin/users/${supportId}/reset-2fa`, undefined],
      ['post', `/admin/users/${supportId}/unlock`, undefined],
    ] as const) {
      const res = await admin[method](path).send(body);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('support_account');
    }

    const staff = (await admin.get('/staff').expect(200)).body;
    expect(staff.map((s: { id: string }) => s.id)).not.toContain(supportId);

    const [support] = await db.select().from(schema.users).where(eq(schema.users.id, supportId));
    expect(support).toMatchObject({
      passwordHash: null,
      email: expect.stringMatching(/\.invalid$/),
    });
    await http()
      .post('/auth/login')
      .send({ email: support!.email, password: 'orice-parola-lunga' })
      .expect(401);

    // Contul de suport nu poate avea parolă (regulă în bază).
    await expect(
      db.update(schema.users).set({ passwordHash: 'x' }).where(eq(schema.users.id, supportId)),
    ).rejects.toThrow();
  });
});
