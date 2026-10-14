import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { createUser, DEMO, loginFully, ownerDb, startApp, verifiedEmail } from './helpers.js';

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

async function login(
  role: 'operator' | 'field_worker' | 'admin',
  institution: DemoInstitution = DEMO.north,
) {
  const user = await createUser(db, config, { role, institution, withTotp: true });
  return { user, agent: await loginFully(server, user) };
}

async function newReport(institution: DemoInstitution = DEMO.north): Promise<string> {
  const res = await request(server as never)
    .post(`/public/institutions/${institution.slug}/reports`)
    .field('categoryId', institution.categoryId)
    .field('lat', '45.75')
    .field('lng', '21.22')
    .field('description', 'Groapă adâncă')
    .field('emailToken', (await verifiedEmail(db, institution)).token)
    .expect(201);
  const [r] = await db
    .select({ id: schema.reports.id })
    .from(schema.reports)
    .where(
      and(
        eq(schema.reports.code, res.body.code),
        eq(schema.reports.institutionId, institution.institutionId),
      ),
    );
  return r!.id;
}

type Agent = Awaited<ReturnType<typeof login>>['agent'];
const act = (agent: Agent, id: string, body: Record<string, unknown>) =>
  agent.post(`/reports/${id}/actions`).send(body);

describe('acțiunile operatorului', () => {
  it('„Validează și alocă”: departament, responsabil, titlu; istoricul are ambii pași', async () => {
    const { user, agent } = await login('operator');
    const id = await newReport();

    const detail = (await agent.get(`/reports/${id}`).expect(200)).body;
    // Departamentul sugerat vine din categoria sesizării.
    expect(detail.suggestedDepartmentId).toBe(DEMO.north.departmentId);

    const res = await act(agent, id, {
      type: 'assign',
      expectedStatus: 'new',
      departmentId: DEMO.north.departmentId,
      assigneeId: user.id,
      title: 'Groapă în carosabil',
      note: 'De verificat urgent',
    }).expect(200);

    expect(res.body).toMatchObject({
      status: 'assigned',
      title: 'Groapă în carosabil',
      department: { id: DEMO.north.departmentId, name: 'Drumuri și trotuare' },
      assignee: { id: user.id, name: 'Utilizator Test' },
    });
    expect(
      res.body.history.map(
        (h: { fromStatus: string | null; toStatus: string }) => `${h.fromStatus}→${h.toStatus}`,
      ),
    ).toEqual(['null→new', 'new→validated', 'validated→assigned']);
    expect(res.body.history[2]).toMatchObject({
      actorName: 'Utilizator Test',
      note: 'De verificat urgent',
    });

    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, id));
    expect(audit).toMatchObject([{ action: 'report.assign', actorUserId: user.id }]);

    // „Alocate mie”
    const mine = (await agent.get('/reports?filter=mine').expect(200)).body;
    expect(mine.map((r: { id: string }) => r.id)).toContain(id);
  });

  it('drumul complet: alocată → în lucru → rezolvată (cu mesaj) → închisă; redeschiderea e posibilă', async () => {
    const { agent } = await login('admin');
    const id = await newReport();
    await act(agent, id, {
      type: 'assign',
      expectedStatus: 'new',
      departmentId: DEMO.north.departmentId,
    }).expect(200);
    await act(agent, id, { type: 'start', expectedStatus: 'assigned' }).expect(200);
    const resolved = await act(agent, id, {
      type: 'resolve',
      expectedStatus: 'in_progress',
      publicNote: 'Groapa a fost astupată.',
    }).expect(200);
    expect(resolved.body.history.at(-1)).toMatchObject({
      toStatus: 'resolved',
      publicNote: 'Groapa a fost astupată.',
    });
    await act(agent, id, { type: 'reopen', expectedStatus: 'resolved' }).expect(200);
    await act(agent, id, { type: 'resolve', expectedStatus: 'in_progress' }).expect(200);
    const closed = await act(agent, id, { type: 'close', expectedStatus: 'resolved' }).expect(200);
    expect(closed.body.status).toBe('closed');
    // Dintr-o sesizare închisă nu se mai poate face nimic.
    const res = await act(agent, id, { type: 'reopen', expectedStatus: 'closed' }).expect(409);
    expect(res.body.code).toBe('invalid_transition');
  });

  it('respingerea cere motiv (vizibil cetățeanului)', async () => {
    const { agent } = await login('operator');
    const id = await newReport();
    await act(agent, id, { type: 'reject', expectedStatus: 'new' }).expect(400);
    await act(agent, id, { type: 'reject', expectedStatus: 'new', publicNote: '  ' }).expect(400);
    const res = await act(agent, id, {
      type: 'reject',
      expectedStatus: 'new',
      publicNote: 'Locul indicat este proprietate privată.',
    }).expect(200);
    expect(res.body.status).toBe('rejected');
    expect(res.body.history.at(-1).publicNote).toBe('Locul indicat este proprietate privată.');
  });

  it('redirecționarea cere instituția și mesajul', async () => {
    const { agent } = await login('operator');
    const id = await newReport();
    await act(agent, id, {
      type: 'redirect',
      expectedStatus: 'new',
      publicNote: 'Nu e a noastră.',
    }).expect(400);
    const res = await act(agent, id, {
      type: 'redirect',
      expectedStatus: 'new',
      redirectTo: 'Compania de Apă',
      publicNote: 'Problema ține de rețeaua de apă; am transmis-o Companiei de Apă.',
    }).expect(200);
    expect(res.body).toMatchObject({ status: 'redirected', redirectedTo: 'Compania de Apă' });
  });

  it('nu se poate sări peste pași (ex. „în lucru” direct dintr-o sesizare nouă)', async () => {
    const { agent } = await login('operator');
    const id = await newReport();
    const res = await act(agent, id, { type: 'start', expectedStatus: 'new' }).expect(409);
    expect(res.body.code).toBe('invalid_transition');
  });

  it('dacă altcineva a modificat sesizarea între timp, acțiunea e refuzată (409)', async () => {
    const { agent } = await login('operator');
    const id = await newReport();
    await act(agent, id, { type: 'validate', expectedStatus: 'new' }).expect(200);
    const res = await act(agent, id, {
      type: 'reject',
      expectedStatus: 'new',
      publicNote: 'Motiv oarecare',
    }).expect(409);
    expect(res.body).toMatchObject({ code: 'stale', currentStatus: 'validated' });
  });

  it('doi operatori care acționează simultan: unul reușește, celălalt primește 409', async () => {
    const a = await login('operator');
    const b = await login('operator');
    const id = await newReport();
    const results = await Promise.all([
      act(a.agent, id, {
        type: 'assign',
        expectedStatus: 'new',
        departmentId: DEMO.north.departmentId,
      }),
      act(b.agent, id, {
        type: 'reject',
        expectedStatus: 'new',
        publicNote: 'Duplicat al altei sesizări',
      }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = results.find((r) => r.status === 200)!.body.status as string;
    const history = await db
      .select({ to: schema.reportStatusHistory.toStatus })
      .from(schema.reportStatusHistory)
      .where(eq(schema.reportStatusHistory.reportId, id));
    // Doar acțiunea câștigătoare a lăsat urme în istoric.
    const steps = history.map((h) => h.to).sort();
    expect(steps).toEqual(
      winner === 'assigned' ? ['assigned', 'new', 'validated'] : ['new', 'rejected'],
    );
  });

  it('nu se poate aloca unui departament sau unei persoane de la altă primărie', async () => {
    const { agent } = await login('operator');
    const id = await newReport();
    const dep = await act(agent, id, {
      type: 'assign',
      expectedStatus: 'new',
      departmentId: DEMO.south.departmentId,
    }).expect(400);
    expect(dep.body.code).toBe('invalid_department');
    const person = await act(agent, id, {
      type: 'assign',
      expectedStatus: 'new',
      departmentId: DEMO.north.departmentId,
      assigneeId: DEMO.south.operatorId,
    }).expect(400);
    expect(person.body.code).toBe('invalid_assignee');
    // Sesizarea a rămas neatinsă.
    expect((await agent.get(`/reports/${id}`).expect(200)).body.status).toBe('new');
  });

  it('o primărie nu poate acționa asupra sesizărilor alteia (404)', async () => {
    const south = await login('admin', DEMO.south);
    const id = await newReport(DEMO.north);
    await act(south.agent, id, { type: 'validate', expectedStatus: 'new' }).expect(404);
  });

  it('executantul nu poate face acțiunile operatorului (403)', async () => {
    const { agent } = await login('field_worker');
    const id = await newReport();
    await act(agent, id, { type: 'validate', expectedStatus: 'new' }).expect(403);
  });

  it('acțiune necunoscută sau date greșite → 400', async () => {
    const { agent } = await login('operator');
    const id = await newReport();
    await act(agent, id, { type: 'sterge', expectedStatus: 'new' }).expect(400);
    await act(agent, id, { type: 'validate', expectedStatus: 'inexistent' }).expect(400);
  });
});

describe('liste pentru operator', () => {
  it('persoanele și șabloanele sunt doar ale primăriei proprii', async () => {
    const { agent } = await login('operator', DEMO.south);
    const staff = (await agent.get('/staff').expect(200)).body as Array<{ id: string }>;
    expect(staff.map((s) => s.id)).toContain(DEMO.south.operatorId);
    expect(staff.map((s) => s.id)).not.toContain(DEMO.north.operatorId);

    const templates = (await agent.get('/response-templates').expect(200)).body;
    expect(templates.length).toBeGreaterThanOrEqual(4);
    expect(templates[0]).toEqual({
      id: expect.any(String),
      title: expect.any(String),
      body: expect.any(String),
    });
  });
});
