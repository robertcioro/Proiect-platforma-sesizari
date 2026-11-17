import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { createUser, DEMO, loginFully, ownerDb, startApp } from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;

// Un cuvânt doar al acestui fișier: căutarea lui arată doar sesizările de aici.
const TAG = `hartapanou${Date.now()}`;
const DAY = 86_400_000;
let n = 0;

async function seed(
  institution: DemoInstitution,
  status: (typeof schema.reports.$inferInsert)['status'],
  opts: { dueInDays?: number; updatedDaysAgo?: number } = {},
) {
  const [r] = await db
    .insert(schema.reports)
    .values({
      institutionId: institution.institutionId,
      code: `HP-${Date.now()}-${n++}`,
      categoryId: institution.categoryId,
      departmentId: institution.departmentId,
      status,
      title: `Groapă ${TAG}`,
      description: `Text secret al cetățeanului ${TAG}`,
      reporterEmail: 'secret-cetatean@example.test',
      emailConfirmedAt: new Date(),
      location: { x: 21.2272 + n / 1000, y: 45.7537 },
      dueAt: new Date(Date.now() + (opts.dueInDays ?? 10) * DAY),
      updatedAt: new Date(Date.now() - (opts.updatedDaysAgo ?? 0) * DAY),
    })
    .returning({ id: schema.reports.id });
  return r!.id;
}

let ids: Record<string, string>;

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  ids = {
    fresh: await seed(DEMO.north, 'new'),
    late: await seed(DEMO.north, 'in_progress', { dueInDays: -3 }),
    resolvedNow: await seed(DEMO.north, 'resolved', { updatedDaysAgo: 2 }),
    resolvedOld: await seed(DEMO.north, 'resolved', { updatedDaysAgo: 60 }),
    rejected: await seed(DEMO.north, 'rejected'),
    other: await seed(DEMO.south, 'new'),
  };
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const pointIds = (body: { points: Array<{ id: string }> }) => body.points.map((p) => p.id).sort();

describe('harta din panou', () => {
  it('implicit doar sesizările deschise ale primăriei, cu poziția și termenul; fără date personale', async () => {
    const operator = await loginFully(server, await createUser(db, config, { withTotp: true }));
    const body = (await operator.get(`/reports/map?q=${TAG}`).expect(200)).body;
    expect(body.truncated).toBe(false);
    expect(pointIds(body)).toEqual([ids.fresh, ids.late].sort());
    const late = body.points.find((p: { id: string }) => p.id === ids.late);
    expect(late).toMatchObject({
      status: 'in_progress',
      isOverdue: true,
      title: `Groapă ${TAG}`,
      location: { lat: 45.7537, lng: expect.any(Number) },
    });
    const text = JSON.stringify(body);
    expect(text).not.toContain('secret-cetatean');
    expect(text).not.toContain('Text secret');
  });

  it('„și rezolvatele”: doar cele din ultimele 30 de zile; filtrele listei se aplică și aici', async () => {
    const admin = await loginFully(
      server,
      await createUser(db, config, { role: 'admin', withTotp: true }),
    );
    const all = (await admin.get(`/reports/map?q=${TAG}&resolved=1`).expect(200)).body;
    expect(pointIds(all)).toEqual([ids.fresh, ids.late, ids.resolvedNow].sort());
    const overdue = (await admin.get(`/reports/map?q=${TAG}&filter=overdue`).expect(200)).body;
    expect(pointIds(overdue)).toEqual([ids.late]);
    const fresh = (await admin.get(`/reports/map?q=${TAG}&filter=new`).expect(200)).body;
    expect(pointIds(fresh)).toEqual([ids.fresh]);
  });

  it('altă primărie nu vede nimic; echipa de teren nu are acces', async () => {
    const south = await loginFully(
      server,
      await createUser(db, config, { institution: DEMO.south, withTotp: true }),
    );
    expect(pointIds((await south.get(`/reports/map?q=${TAG}`).expect(200)).body)).toEqual([
      ids.other,
    ]);
    const field = await loginFully(
      server,
      await createUser(db, config, { role: 'field_worker', withTotp: true }),
    );
    await field.get('/reports/map').expect(403);
  });
});
