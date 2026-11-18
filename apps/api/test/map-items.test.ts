import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { and, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { createUser, DEMO, loginFully, ownerDb, startApp } from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;
let operator: Agent;
let admin: Agent;
let fieldWorker: Agent;
let otherAdmin: Agent;

const A = DEMO.north;
const B = DEMO.south;

async function setCityMap(institutionId: string, on: boolean) {
  await db
    .update(schema.institutions)
    .set({ features: sql`features || ${JSON.stringify({ cityMap: on })}::jsonb` })
    .where(eq(schema.institutions.id, institutionId));
}

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  operator = await loginFully(server, await createUser(db, config, { withTotp: true }));
  admin = await loginFully(server, await createUser(db, config, { role: 'admin', withTotp: true }));
  fieldWorker = await loginFully(
    server,
    await createUser(db, config, { role: 'field_worker', withTotp: true }),
  );
  otherAdmin = await loginFully(
    server,
    await createUser(db, config, { role: 'admin', institution: B, withTotp: true }),
  );
});

afterAll(async () => {
  await setCityMap(A.institutionId, false);
  await setCityMap(B.institutionId, false);
  await app.close();
  await closeDb();
});

const outage = {
  kind: 'outage',
  utility: 'water',
  title: 'Fără apă pe strada Morii',
  description: 'Țeavă spartă; echipa lucrează.',
  address: 'Str. Morii, între nr. 2 și 40',
  lat: 45.7537,
  lng: 21.2257,
  radiusMeters: 300,
  endsAt: new Date(Date.now() + 6 * 3_600_000).toISOString(),
};

describe('harta orașului (personal)', () => {
  it('funcția oprită (implicit): rutele nu există; echipa de teren nu are acces', async () => {
    await setCityMap(A.institutionId, false);
    await operator.get('/staff/map-items').expect(404);
    await setCityMap(A.institutionId, true);
    await fieldWorker.get('/staff/map-items').expect(403);
  });

  it('avarie: creare, modificare, încheiere; în jurnal; altă primărie nu o vede', async () => {
    await setCityMap(A.institutionId, true);
    await setCityMap(B.institutionId, true);
    const created = (await operator.post('/staff/map-items').send(outage).expect(201)).body;
    expect(created).toMatchObject({
      kind: 'outage',
      utility: 'water',
      status: 'active',
      isPublic: true,
      radiusMeters: 300,
      location: { lat: 45.7537, lng: 21.2257 },
    });

    const moved = (
      await admin
        .patch(`/staff/map-items/${created.id}`)
        .send({ description: 'Estimăm apa înapoi la ora 18.', radiusMeters: 500 })
        .expect(200)
    ).body;
    expect(moved).toMatchObject({
      description: 'Estimăm apa înapoi la ora 18.',
      radiusMeters: 500,
    });
    await admin.patch(`/staff/map-items/${created.id}`).send({ status: 'done' }).expect(200);

    const current = (await operator.get('/staff/map-items').expect(200)).body;
    expect(current.map((i: { id: string }) => i.id)).toContain(created.id);
    expect((await otherAdmin.get('/staff/map-items').expect(200)).body).not.toContainEqual(
      expect.objectContaining({ id: created.id }),
    );
    await otherAdmin
      .patch(`/staff/map-items/${created.id}`)
      .send({ title: 'Altă primărie' })
      .expect(404);

    const actions = (
      await db
        .select({ action: schema.auditLog.action })
        .from(schema.auditLog)
        .where(
          and(eq(schema.auditLog.entityType, 'map_item'), eq(schema.auditLog.entityId, created.id)),
        )
    ).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining(['map_item.created', 'map_item.updated', 'map_item.finished']),
    );
  });

  it('reguli: avaria cere ce e afectat (doar ea); perioada; zona; tipul nu se schimbă', async () => {
    await setCityMap(A.institutionId, true);
    const send = (body: Record<string, unknown>) => operator.post('/staff/map-items').send(body);
    await send({ ...outage, utility: undefined }).expect(400);
    await send({ ...outage, kind: 'works' }).expect(400);
    await send({ ...outage, radiusMeters: 5 }).expect(400);
    await send({
      ...outage,
      startsAt: '2030-01-02T10:00:00Z',
      endsAt: '2030-01-01T10:00:00Z',
    }).expect(400);
    await send({ ...outage, title: 'x' }).expect(400);

    const works = (
      await send({
        kind: 'works',
        title: 'Asfaltare Bulevardul Revoluției',
        lat: 45.75,
        lng: 21.23,
        status: 'planned',
        startsAt: '2030-05-01T06:00:00Z',
        endsAt: '2030-05-20T16:00:00Z',
      }).expect(201)
    ).body;
    expect(works).toMatchObject({ kind: 'works', utility: null, status: 'planned' });
    await operator
      .patch(`/staff/map-items/${works.id}`)
      .send({ kind: 'outage' })
      .expect((r) => expect(r.body.kind ?? 'works').toBe('works'));
    await operator.patch(`/staff/map-items/${works.id}`).send({ utility: 'water' }).expect(400);
    await operator
      .patch(`/staff/map-items/${works.id}`)
      .send({ endsAt: '2030-04-01T00:00:00Z' })
      .expect(400);
    // Ascuns de pe harta publică: personalul îl vede în continuare.
    const hidden = (
      await operator.patch(`/staff/map-items/${works.id}`).send({ isPublic: false }).expect(200)
    ).body;
    expect(hidden.isPublic).toBe(false);
  });

  it('pentru cetățeni: doar punctele publice, în plan sau în desfășurare; fără câmpuri interne', async () => {
    await setCityMap(A.institutionId, true);
    await setCityMap(B.institutionId, true);
    const tag = `Public ${Date.now()}`;
    const make = async (over: Record<string, unknown>) =>
      (
        await admin
          .post('/staff/map-items')
          .send({ ...outage, ...over })
          .expect(201)
      ).body.id as string;
    const shown = await make({ title: `${tag} activ` });
    const planned = await make({ title: `${tag} în plan`, status: 'planned' });
    const hidden = await make({ title: `${tag} ascuns`, isPublic: false });
    const done = await make({ title: `${tag} încheiat` });
    await admin.patch(`/staff/map-items/${done}`).send({ status: 'done' }).expect(200);

    const http = request(server as never);
    const base = `/public/institutions/${A.slug}/city-map`;
    const list = (await http.get(base).expect(200)).body as Array<Record<string, unknown>>;
    const ids = list.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining([shown, planned]));
    expect(ids).not.toContain(hidden);
    expect(ids).not.toContain(done);
    const one = list.find((i) => i.id === shown)!;
    expect(one).not.toHaveProperty('isPublic');
    expect(one).not.toHaveProperty('createdBy');
    // Pagina unui punct încheiat rămâne (cu „Încheiat”); cel ascuns nu există.
    expect((await http.get(`${base}/${done}`).expect(200)).body.status).toBe('done');
    await http.get(`${base}/${hidden}`).expect(404);
    // Al altei primării, prin adresa primăriei A: nu există.
    const other = (
      await otherAdmin
        .post('/staff/map-items')
        .send({ ...outage, title: `${tag} B` })
        .expect(201)
    ).body.id;
    await http.get(`${base}/${other}`).expect(404);
    // Funcția oprită: nimic public.
    await setCityMap(A.institutionId, false);
    await http.get(base).expect(404);
    expect(
      (await http.get(`/public/institutions/${A.slug}`).expect(200)).body.features.cityMap,
    ).toBe(false);
  });
});
