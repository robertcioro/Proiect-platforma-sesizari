import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import type { DemoInstitution } from '@sesizo/db/testing';
import { createUser, DEMO, loginFully, ownerDb, startApp } from './helpers.js';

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

async function loginAs(
  role: 'operator' | 'field_worker' | 'admin',
  institution: DemoInstitution = DEMO.north,
) {
  const user = await createUser(db, config, { role, institution, withTotp: true });
  return { user, agent: await loginFully(server, user) };
}

describe('izolare între instituții prin API', () => {
  it('fiecare instituție își vede doar departamentele proprii', async () => {
    const north = await loginAs('operator', DEMO.north);
    const south = await loginAs('operator', DEMO.south);

    const n = await north.agent.get('/departments').expect(200);
    const s = await south.agent.get('/departments').expect(200);

    const nIds = n.body.map((d: { id: string }) => d.id);
    const sIds = s.body.map((d: { id: string }) => d.id);
    expect(nIds).toContain(DEMO.north.departmentId);
    expect(nIds).not.toContain(DEMO.south.departmentId);
    expect(sIds).toContain(DEMO.south.departmentId);
    expect(sIds).not.toContain(DEMO.north.departmentId);
  });

  it('adminul lui A creează departamente doar în A, orice ar trimite în cerere', async () => {
    const { agent } = await loginAs('admin', DEMO.north);
    const res = await agent
      .post('/departments')
      .send({ name: 'Spații verzi', institutionId: DEMO.south.institutionId })
      .expect(201);
    const [row] = await db
      .select()
      .from(schema.departments)
      .where(eq(schema.departments.id, res.body.id));
    expect(row!.institutionId).toBe(DEMO.north.institutionId);
  });
});

describe('permisiuni pe rol', () => {
  it('operatorul și executantul pot vedea departamentele', async () => {
    await (await loginAs('operator')).agent.get('/departments').expect(200);
    await (await loginAs('field_worker')).agent.get('/departments').expect(200);
  });

  it('operatorul NU poate crea departamente (403)', async () => {
    const { agent } = await loginAs('operator');
    const res = await agent.post('/departments').send({ name: 'Iluminat' }).expect(403);
    expect(res.body.code).toBe('forbidden');
  });

  it('executantul NU poate crea departamente (403)', async () => {
    const { agent } = await loginAs('field_worker');
    await agent.post('/departments').send({ name: 'Iluminat' }).expect(403);
  });

  it('adminul poate crea departamente, iar acțiunea apare în jurnalul de audit', async () => {
    const { user, agent } = await loginAs('admin');
    const res = await agent
      .post('/departments')
      .send({ name: 'Iluminat public', email: 'iluminat@demo-nord.example.test' })
      .expect(201);
    expect(res.body).toMatchObject({ name: 'Iluminat public' });

    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, res.body.id));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: 'department.created',
      actorUserId: user.id,
      institutionId: DEMO.north.institutionId,
    });
  });

  it('date invalide sunt respinse (400)', async () => {
    const { agent } = await loginAs('admin');
    await agent.post('/departments').send({ name: 'X' }).expect(400);
  });
});
