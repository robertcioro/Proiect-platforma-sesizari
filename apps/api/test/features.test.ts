import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { FEATURES, OFF_BY_DEFAULT, PLATFORM_INSTITUTION_ID, type FeatureKey } from '@sesizo/shared';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import {
  altchaPayload,
  createUser,
  loginFully,
  totpCode,
  ownerDb,
  sendConfirmed,
  startApp,
  TEST_PASSWORD,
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
type Inst = DemoInstitution & { categoryId: string; departmentId: string };
// O instituție doar pentru acest fișier: oprirea funcțiilor nu afectează alte teste.
let inst: Inst;
let platform: request.Agent;
let admin: request.Agent;
let operator: request.Agent;

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  const institutionId = randomUUID();
  const slug = `functii-${Date.now()}`;
  await db
    .insert(schema.institutions)
    .values({ id: institutionId, slug, name: 'Primăria Funcții' });
  const [c] = await db
    .insert(schema.categories)
    .values({ institutionId, name: 'Drumuri', slaHours: 240 })
    .returning({ id: schema.categories.id });
  const [d] = await db
    .insert(schema.departments)
    .values({ institutionId, name: 'Drumuri' })
    .returning({ id: schema.departments.id });
  inst = { institutionId, slug, categoryId: c!.id, departmentId: d!.id } as unknown as Inst;
  platform = await loginFully(
    server,
    await createUser(db, config, { institution: PLATFORM, role: 'super_admin', withTotp: true }),
  );
  admin = await loginFully(
    server,
    await createUser(db, config, { institution: inst, role: 'admin', withTotp: true }),
  );
  operator = await loginFully(
    server,
    await createUser(db, config, { institution: inst, withTotp: true }),
  );
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);

async function setFeatures(features: Partial<Record<FeatureKey, boolean>>) {
  return (
    await platform.put(`/platform/institutions/${inst.institutionId}/features`).send({ features })
  ).body;
}

async function submit() {
  const res = await sendConfirmed(
    app,
    http()
      .post(`/public/institutions/${inst.slug}/reports`)
      .field('categoryId', inst.categoryId)
      .field('lat', '45.75')
      .field('lng', '21.22')
      .expect(201),
  );
  const [r] = await db
    .select({ id: schema.reports.id })
    .from(schema.reports)
    .where(
      and(
        eq(schema.reports.institutionId, inst.institutionId),
        eq(schema.reports.code, res.body.code),
      ),
    );
  return { ...(res.body as { code: string; registration: string | null }), id: r!.id };
}

describe('funcțiile instituției, setate din platformă', () => {
  it('implicit toate pornite; doar proprietarul platformei le schimbă; se notează în jurnal', async () => {
    const list = (await platform.get('/platform/institutions').expect(200)).body;
    const mine = list.find((i: { id: string }) => i.id === inst.institutionId);
    expect(FEATURES.every((k) => mine.features[k] === !OFF_BY_DEFAULT.has(k))).toBe(true);

    // Adminul primăriei nu poate, nici direct, nici prin ruta platformei.
    await admin
      .put(`/platform/institutions/${inst.institutionId}/features`)
      .send({ features: { dashboard: false } })
      .expect(403);

    const f = await setFeatures({ dashboard: false });
    expect(f.dashboard).toBe(false);
    expect(f.registry).toBe(true);
    const me = (await admin.get('/auth/me').expect(200)).body;
    expect(me.institution.features.dashboard).toBe(false);

    const audit = await db
      .select({ action: schema.auditLog.action, metadata: schema.auditLog.metadata })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.institutionId, inst.institutionId),
          eq(schema.auditLog.action, 'institution.features_set'),
        ),
      );
    // Programările și harta orașului sunt oprite implicit, deci apar printre funcțiile oprite.
    expect(audit.at(-1)!.metadata).toMatchObject({
      by: 'platform',
      off: ['dashboard', 'appointments', 'cityMap'],
    });
    await setFeatures({});
  });

  it('rapoarte și registru oprite: rutele răspund 404; reporniți: merg din nou', async () => {
    await setFeatures({ dashboard: false, registry: false });
    expect((await admin.get('/admin/dashboard').expect(404)).body.code).toBe('feature_disabled');
    await admin.get('/admin/reports.csv').expect(404);
    await admin.get('/admin/registry').expect(404);
    // Fără registru automat: sesizarea nu primește număr (termenul curge normal).
    const r = await submit();
    expect(r.registration).toBeNull();

    await setFeatures({});
    await admin.get('/admin/dashboard').expect(200);
    await admin.get('/admin/registry').expect(200);
    expect((await submit()).registration).toMatch(/^Nr\. \d+ \//);
  });

  it('funcțiile publice oprite: hartă, susținere, „Sesizările mele” → 404; pagina primăriei le ascunde', async () => {
    await setFeatures({ publicMap: false, supporters: false, myReports: false });
    const base = `/public/institutions/${inst.slug}`;
    await http().get(`${base}/map`).expect(404);
    await http()
      .get(`${base}/nearby`)
      .query({ categoryId: inst.categoryId, lat: '45.75', lng: '21.22' })
      .expect(404);
    const r = await submit();
    await http()
      .post(`${base}/reports/${r.code}/support`)
      .send({ email: 'x@example.test', altcha: await altchaPayload(server) })
      .expect(404);
    await http()
      .post(`${base}/my-reports-link`)
      .send({ email: 'x@example.test', altcha: await altchaPayload(server) })
      .expect(404);
    const page = (await http().get(base).expect(200)).body;
    expect(page.features).toEqual({
      publicMap: false,
      supporters: false,
      myReports: false,
      appointments: false,
      cityMap: false,
    });

    await setFeatures({});
    await http().get(`${base}/map`).expect(200);
  });

  it('redirecționarea oprită: acțiunea e refuzată', async () => {
    await setFeatures({ redirect: false });
    const r = await submit();
    await operator
      .post(`/reports/${r.id}/actions`)
      .send({
        type: 'redirect',
        expectedStatus: 'new',
        redirectTo: 'Compania de Apă',
        publicNote: 'Am trimis-o la Compania de Apă.',
      })
      .expect(404);
    await setFeatures({});
    await operator
      .post(`/reports/${r.id}/actions`)
      .send({
        type: 'redirect',
        expectedStatus: 'new',
        redirectTo: 'Compania de Apă',
        publicNote: 'Am trimis-o la Compania de Apă.',
      })
      .expect(200);
  });

  it('echipa din teren oprită: executantul e scos și nu mai poate intra; nu mai primește lucrări; reactivat: merge', async () => {
    const worker = await createUser(db, config, {
      institution: inst,
      role: 'field_worker',
      withTotp: true,
    });
    const field = await loginFully(server, worker);
    await field.get('/field/tasks').expect(200);
    expect(
      (await operator.get('/staff').expect(200)).body.map((u: { id: string }) => u.id),
    ).toContain(worker.id);

    await setFeatures({ fieldTeam: false });
    // Sesiunea deschisă nu mai merge; autentificarea nouă e refuzată (ca un cont inactiv).
    await field.get('/field/tasks').expect(401);
    await http()
      .post('/auth/login')
      .send({ email: worker.email, password: TEST_PASSWORD })
      .expect(401);
    expect(
      (await operator.get('/staff').expect(200)).body.map((u: { id: string }) => u.id),
    ).not.toContain(worker.id);
    const r = await submit();
    await operator
      .post(`/reports/${r.id}/actions`)
      .send({
        type: 'assign',
        expectedStatus: 'new',
        departmentId: inst.departmentId,
        assigneeId: worker.id,
      })
      .expect(400);
    // Nici conturi noi de executant.
    await admin
      .post('/admin/users')
      .send({
        name: 'Executant Nou',
        email: `exec-${Date.now()}@example.test`,
        role: 'field_worker',
      })
      .expect(400);

    await setFeatures({});
    // Din nou în aplicație (codul 2FA din intervalul următor: același cod nu se refolosește).
    const again = request.agent(server as never);
    await again
      .post('/auth/login')
      .send({ email: worker.email, password: TEST_PASSWORD })
      .expect(200);
    await again
      .post('/auth/2fa/verify')
      .send({ code: totpCode(worker.totpSecret!, 30) })
      .expect(200, { state: 'active' });
    await again.get('/field/tasks').expect(200);
  });
});
