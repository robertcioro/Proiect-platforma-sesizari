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
let operator: Awaited<ReturnType<typeof loginFully>>;

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  operator = await loginFully(server, await createUser(db, config, { withTotp: true }));
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);

async function citizenReport(
  institution: DemoInstitution,
  opts: { categoryId?: string; lat?: number; lng?: number } = {},
) {
  const { token } = await verifiedEmail(db, institution, 'autor-harta@example.test');
  const res = await http()
    .post(`/public/institutions/${institution.slug}/reports`)
    .field('categoryId', opts.categoryId ?? institution.categoryId)
    .field('lat', String(opts.lat ?? 45.7512345))
    .field('lng', String(opts.lng ?? 21.2287654))
    .field('description', 'Text privat: Maria Ionescu, scara B')
    .field('address', 'Lângă blocul meu, ap. 4')
    .field('emailToken', token)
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
  return { id: r!.id, code: res.body.code as string };
}

const act = (id: string, body: Record<string, unknown>) =>
  operator.post(`/reports/${id}/actions`).send(body).expect(200);

async function mapCodes(query: Record<string, string> = {}, slug = 'demo-nord') {
  const res = await http().get(`/public/institutions/${slug}/map`).query(query).expect(200);
  return (res.body as Array<{ code: string }>).map((r) => r.code);
}

describe('harta publică', () => {
  it('apare doar după validare; fără date personale; coordonate rotunjite', async () => {
    const r = await citizenReport(DEMO.north);
    expect(await mapCodes()).not.toContain(r.code);

    await act(r.id, { type: 'validate', expectedStatus: 'new', title: 'Groapă în carosabil' });
    const res = await http().get('/public/institutions/demo-nord/map').expect(200);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    const item = res.body.find((x: { code: string }) => x.code === r.code);
    expect(item).toEqual({
      code: r.code,
      title: 'Groapă în carosabil',
      category: { id: DEMO.north.categoryId, name: 'Drumuri' },
      status: 'validated',
      state: 'open',
      lat: 45.7512,
      lng: 21.2288,
      createdAt: expect.any(String),
      supporters: 0,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/Ionescu|blocul|example\.test/);
  });

  it('„Validează și alocă” publică; respingerea și redirecționarea retrag de pe hartă', async () => {
    const a = await citizenReport(DEMO.north);
    await act(a.id, {
      type: 'assign',
      expectedStatus: 'new',
      departmentId: DEMO.north.departmentId,
    });
    expect(await mapCodes()).toContain(a.code);

    const b = await citizenReport(DEMO.north);
    await act(b.id, { type: 'validate', expectedStatus: 'new' });
    await act(b.id, { type: 'reject', expectedStatus: 'validated', publicNote: 'Teren privat.' });
    // Închisă după respingere: tot nu apare.
    await act(b.id, { type: 'close', expectedStatus: 'rejected' });
    expect(await mapCodes()).not.toContain(b.code);

    const c = await citizenReport(DEMO.north);
    await act(c.id, { type: 'validate', expectedStatus: 'new' });
    await act(c.id, {
      type: 'redirect',
      expectedStatus: 'validated',
      redirectTo: 'Compania de Apă',
      publicNote: 'E de competența Companiei de Apă.',
    });
    expect(await mapCodes()).not.toContain(c.code);
  });

  it('o sesizare îmbinată dispare de pe hartă; cea păstrată rămâne', async () => {
    const main = await citizenReport(DEMO.north, { lat: 45.71, lng: 21.15 });
    const dup = await citizenReport(DEMO.north, { lat: 45.7101, lng: 21.15 });
    await act(main.id, { type: 'validate', expectedStatus: 'new' });
    await act(dup.id, { type: 'validate', expectedStatus: 'new' });
    await operator
      .post(`/reports/${dup.id}/merge`)
      .send({ intoId: main.id, expectedStatus: 'validated' })
      .expect(200);
    const codes = await mapCodes();
    expect(codes).toContain(main.code);
    expect(codes).not.toContain(dup.code);
  });

  it('filtre: stare, categorie, perioadă', async () => {
    const otherCategory = DEMO.north.categoryId.replace(/1$/, '2');
    const open = await citizenReport(DEMO.north, { categoryId: otherCategory });
    await act(open.id, { type: 'validate', expectedStatus: 'new' });
    const done = await citizenReport(DEMO.north);
    await act(done.id, {
      type: 'assign',
      expectedStatus: 'new',
      departmentId: DEMO.north.departmentId,
    });
    await act(done.id, { type: 'resolve', expectedStatus: 'assigned' });

    expect(await mapCodes({ stare: 'open' })).toContain(open.code);
    expect(await mapCodes({ stare: 'open' })).not.toContain(done.code);
    expect(await mapCodes({ stare: 'resolved' })).toContain(done.code);
    expect(await mapCodes({ stare: 'resolved' })).not.toContain(open.code);
    expect(await mapCodes({ categorie: otherCategory })).toContain(open.code);
    expect(await mapCodes({ categorie: otherCategory })).not.toContain(done.code);

    // Mai veche de 30 de zile: apare la 90, nu la 30.
    await db
      .update(schema.reports)
      .set({ createdAt: new Date(Date.now() - 40 * 86_400_000) })
      .where(eq(schema.reports.id, open.id));
    expect(await mapCodes({ zile: '30' })).not.toContain(open.code);
    expect(await mapCodes({ zile: '90' })).toContain(open.code);

    await http().get('/public/institutions/demo-nord/map').query({ zile: '7' }).expect(400);
    await http().get('/public/institutions/demo-nord/map').query({ stare: 'toate' }).expect(400);
  });

  it('o primărie nu vede sesizările alteia', async () => {
    const s = await citizenReport(DEMO.south, { lat: 46.18, lng: 21.31 });
    const south = await loginFully(
      server,
      await createUser(db, config, { institution: DEMO.south, withTotp: true }),
    );
    await south
      .post(`/reports/${s.id}/actions`)
      .send({ type: 'validate', expectedStatus: 'new', title: 'Doar la Primăria Sud' })
      .expect(200);
    // Numerele se repetă între primării (fiecare are SZ-…-000001): comparăm după titlu.
    const titles = async (slug: string) =>
      (await http().get(`/public/institutions/${slug}/map`).expect(200)).body.map(
        (r: { title: string }) => r.title,
      );
    expect(await titles('demo-sud')).toContain('Doar la Primăria Sud');
    expect(await titles('demo-nord')).not.toContain('Doar la Primăria Sud');
  });
});

describe('o sesizare publică (pagina „Mă afectează și pe mine”)', () => {
  it('doar dacă e publică și doar la primăria ei', async () => {
    const r = await citizenReport(DEMO.north);
    await http().get(`/public/institutions/demo-nord/public-reports/${r.code}`).expect(404);
    await act(r.id, { type: 'validate', expectedStatus: 'new' });
    const res = await http()
      .get(`/public/institutions/demo-nord/public-reports/${r.code}`)
      .expect(200);
    expect(res.body).toMatchObject({ code: r.code, state: 'open', title: 'Drumuri' });
    expect(JSON.stringify(res.body)).not.toMatch(/Ionescu|blocul/);
    // Același număr prin altă primărie: nu se găsește (sau e altă sesizare a acelei primării).
    const south = await http().get(`/public/institutions/demo-sud/public-reports/${r.code}`);
    if (south.status === 200) expect(south.body.title).not.toBe('Groapă în carosabil');
    else expect(south.status).toBe(404);
    await http().get('/public/institutions/demo-nord/public-reports/nu-e-cod').expect(400);
  });
});
