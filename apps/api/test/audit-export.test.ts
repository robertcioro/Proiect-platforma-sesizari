import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { and, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { createUser, DEMO, loginFully, ownerDb, sentMail, startApp } from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;

// Instituția internă „Platformă” (proprietarii platformei).
const PLATFORM = {
  institutionId: PLATFORM_INSTITUTION_ID,
  slug: 'platforma',
} as unknown as DemoInstitution;

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const login = async (
  role: 'admin' | 'operator' | 'field_worker' | 'super_admin',
  inst = DEMO.north,
) => {
  const user = await createUser(db, config, {
    institution: role === 'super_admin' ? PLATFORM : inst,
    role,
    withTotp: true,
  });
  return { user, agent: await loginFully(server, user) };
};

/** Un rând de jurnal cu un semn unic, scris direct (ca să-l putem căuta în export). */
async function marker(institutionId: string) {
  const tag = randomUUID();
  await db.insert(schema.auditLog).values({
    institutionId,
    action: 'test.marker',
    entityType: 'test',
    entityId: tag,
  });
  return tag;
}

const exportedRows = (institutionId: string, action: string) =>
  db
    .select()
    .from(schema.auditLog)
    .where(
      and(eq(schema.auditLog.institutionId, institutionId), eq(schema.auditLog.action, action)),
    );

describe('exportul jurnalului de audit – administratorul instituției', () => {
  it('descarcă jurnalul instituției lui, cu verificarea lanțului și amprenta; exportul intră în jurnal', async () => {
    const north = await marker(DEMO.north.institutionId);
    const { user, agent } = await login('admin');
    const res = await agent.post('/admin/audit/export').send({}).expect(200);

    expect(res.body.institution).toBe(DEMO.north.name);
    expect(res.body.integrity).toMatchObject({ intact: true });
    expect(res.body.integrity.checked).toBeGreaterThan(0);
    expect(res.body.lastHash).toMatch(/^[0-9a-f]{64}$/);
    expect(res.body.truncated).toBe(false);
    const ids = res.body.rows.map((r: { entityId: string }) => r.entityId);
    expect(ids).toContain(north);
    // Cele mai vechi primele (ordinea dintr-un registru).
    const times = res.body.rows.map((r: { createdAt: string }) => Date.parse(r.createdAt));
    expect([...times].sort((a, b) => a - b)).toEqual(times);

    const logged = (await exportedRows(DEMO.north.institutionId, 'audit.exported')).filter(
      (r) => r.actorUserId === user.id,
    );
    expect(logged).toHaveLength(1);
    expect(logged[0]!.metadata).toMatchObject({ rows: res.body.rows.length });
  });

  it('filtrele (acțiune, perioadă) se aplică și exportului', async () => {
    await marker(DEMO.north.institutionId);
    const { agent } = await login('admin');
    const today = new Date().toISOString().slice(0, 10);
    const res = await agent
      .post('/admin/audit/export')
      .send({ action: 'test.marker', from: today, to: today })
      .expect(200);
    expect(res.body.rows.length).toBeGreaterThan(0);
    expect(res.body.rows.every((r: { action: string }) => r.action === 'test.marker')).toBe(true);
    const empty = await agent
      .post('/admin/audit/export')
      .send({ action: 'test.marker', to: '2020-01-01' })
      .expect(200);
    expect(empty.body.rows).toEqual([]);
    await agent.post('/admin/audit/export').send({ from: 'ieri' }).expect(400);
  });

  it('nu vede jurnalul altei instituții', async () => {
    const south = await marker(DEMO.south.institutionId);
    const { agent } = await login('admin');
    const res = await agent.post('/admin/audit/export').send({}).expect(200);
    expect(res.body.rows.map((r: { entityId: string }) => r.entityId)).not.toContain(south);
  });

  it('operatorul și echipa din teren nu au acces; nici fără autentificare', async () => {
    for (const role of ['operator', 'field_worker'] as const) {
      const { agent } = await login(role);
      await agent.post('/admin/audit/export').send({}).expect(403);
    }
    const { agent: owner } = await login('super_admin');
    await owner.post('/admin/audit/export').send({}).expect(403);
  });

  it('cere confirmarea identității dacă a trecut prea mult de la ultima', async () => {
    const { user, agent } = await login('admin');
    await db
      .update(schema.sessions)
      .set({ reauthAt: sql`now() - interval '10 minutes'` })
      .where(eq(schema.sessions.userId, user.id));
    const res = await agent.post('/admin/audit/export').send({}).expect(403);
    expect(res.body.code).toBe('reauth_required');
  });
});

describe('exportul jurnalului de audit – proprietarul platformei', () => {
  it('descarcă jurnalul unei instituții; adminii ei văd în jurnal și primesc email', async () => {
    const north = await marker(DEMO.north.institutionId);
    const { user: adminUser } = await login('admin');
    const { user, agent } = await login('super_admin');
    const res = await agent
      .post(`/platform/institutions/${DEMO.north.institutionId}/audit/export`)
      .send({})
      .expect(200);
    expect(res.body.institution).toBe(DEMO.north.name);
    expect(res.body.integrity.intact).toBe(true);
    expect(res.body.rows.map((r: { entityId: string }) => r.entityId)).toContain(north);

    // Jurnalul instituției: cine a descărcat (proprietarul, cu emailul lui).
    const inInstitution = (await exportedRows(DEMO.north.institutionId, 'audit.exported')).filter(
      (r) => (r.metadata as { by?: string }).by?.includes(user.email),
    );
    expect(inInstitution).toHaveLength(1);
    // Jurnalul platformei.
    const inPlatform = (
      await exportedRows(PLATFORM_INSTITUTION_ID, 'platform.audit_exported')
    ).filter((r) => r.actorUserId === user.id);
    expect(inPlatform).toHaveLength(1);
    expect(inPlatform[0]!.entityId).toBe(DEMO.north.institutionId);
    // Email către adminii instituției.
    const mail = sentMail(app).lastTo(adminUser.email);
    expect(mail?.subject).toBe('Echipa platformei a descărcat jurnalul de audit al instituției');
  });

  it('descarcă și jurnalul platformei (fără email către instituții)', async () => {
    const own = await marker(PLATFORM_INSTITUTION_ID);
    const { user, agent } = await login('super_admin');
    const before = sentMail(app).sent.length;
    const res = await agent
      .post(`/platform/institutions/${PLATFORM_INSTITUTION_ID}/audit/export`)
      .send({})
      .expect(200);
    expect(res.body.rows.map((r: { entityId: string }) => r.entityId)).toContain(own);
    expect(sentMail(app).sent.length).toBe(before);
    const logged = (await exportedRows(PLATFORM_INSTITUTION_ID, 'platform.audit_exported')).filter(
      (r) => r.actorUserId === user.id,
    );
    expect(logged).toHaveLength(1);
  });

  it('adminul unei instituții nu poate folosi exportul proprietarului; o instituție inexistentă dă 404', async () => {
    const { agent: admin } = await login('admin');
    await admin
      .post(`/platform/institutions/${DEMO.south.institutionId}/audit/export`)
      .send({})
      .expect(403);
    await admin
      .post(`/platform/institutions/${DEMO.north.institutionId}/audit/export`)
      .send({})
      .expect(403);
    const { agent: owner } = await login('super_admin');
    await owner.post(`/platform/institutions/${randomUUID()}/audit/export`).send({}).expect(404);
  });
});
