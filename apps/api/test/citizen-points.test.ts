import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { itemPoints, levelFor, progressFor, type PointsFacts } from '../src/citizen/points.js';
import { altchaPayload, citizenEmail, ownerDb, sentMail, startApp } from './helpers.js';

const fact = (p: Partial<PointsFacts> = {}): PointsFacts => ({
  role: 'reporter',
  institution: 'Primăria A',
  createdAt: '2026-11-05T10:00:00.000Z',
  wasValidated: false,
  wasResolved: false,
  gaveFeedback: false,
  supporters: 0,
  ...p,
});

describe('punctele (calcul)', () => {
  it('tabelul de puncte: validată 10, rezolvată 20, părere 5, susținută rezolvată 3', () => {
    expect(itemPoints(fact())).toBe(0);
    expect(itemPoints(fact({ wasValidated: true }))).toBe(10);
    expect(itemPoints(fact({ wasValidated: true, wasResolved: true, gaveFeedback: true }))).toBe(
      35,
    );
    expect(itemPoints(fact({ role: 'supporter', wasValidated: true }))).toBe(0);
    expect(itemPoints(fact({ role: 'supporter', wasResolved: true }))).toBe(3);
  });

  it('nivelurile: Spotter, Explorer, Fixer, Game changer, Local hero', () => {
    expect(levelFor(0)).toMatchObject({ number: 1, key: 'spotter', next: { min: 50 } });
    expect(levelFor(49).key).toBe('spotter');
    expect(levelFor(50).key).toBe('explorer');
    expect(levelFor(100).progress).toBe(0.5);
    expect(levelFor(150).key).toBe('fixer');
    expect(levelFor(400).key).toBe('gameChanger');
    expect(levelFor(5000)).toMatchObject({ number: 5, key: 'localHero', next: null, progress: 1 });
  });

  it('insignele și orașul cu cele mai multe sesizări', () => {
    const months = ['2026-08-10', '2026-09-10', '2026-10-10'];
    const p = progressFor([
      ...months.map((d) =>
        fact({ createdAt: `${d}T10:00:00Z`, wasResolved: true, gaveFeedback: true }),
      ),
      fact({ institution: 'Primăria B', supporters: 4 }),
      ...Array.from({ length: 5 }, () => fact({ role: 'supporter' })),
    ]);
    const earned = Object.fromEntries(p.badges.map((b) => [b.key, b.earned]));
    expect(earned).toEqual({
      firstResolved: true,
      fiveResolved: false,
      steady: true,
      goodNeighbour: true,
      checker: true,
      noBorders: true,
    });
    expect(p.topInstitution).toBe('Primăria A');
    expect(p.stats).toMatchObject({ reported: 4, supported: 5, resolved: 3, supporters: 4 });
    expect(p.points).toBe(3 * 25);
  });
});

let app: INestApplication;
let server: unknown;
let db: Db;
let closeDb: () => Promise<void>;
let inst: DemoInstitution & { categoryId: string };

beforeAll(async () => {
  ({ app, server } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  const institutionId = randomUUID();
  const slug = `puncte-${Date.now()}`;
  await db.insert(schema.institutions).values({ id: institutionId, slug, name: 'Primăria Puncte' });
  const [c] = await db
    .insert(schema.categories)
    .values({ institutionId, name: 'Iluminat', slaHours: 240 })
    .returning({ id: schema.categories.id });
  inst = { institutionId, slug, categoryId: c!.id } as never;
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);

async function account() {
  const email = citizenEmail();
  await http()
    .post('/citizen/register')
    .send({
      name: 'Ana Ionescu',
      email,
      password: 'o fraza lunga de proba',
      altcha: await altchaPayload(server),
    })
    .expect(202);
  await new Promise((r) => setTimeout(r, 150));
  const token = sentMail(app)
    .lastTo(email)!
    .text.match(/\/cont\/confirmare\/([A-Za-z0-9_-]{43})/)![1]!;
  const res = await http().post(`/citizen/verify/${token}`).expect(200);
  const raw = res.headers['set-cookie'] as unknown as string[];
  return raw.find((c) => c.startsWith('csid='))!.split(';')[0]!;
}

async function reportFromAccount(cookie: string) {
  const res = await http()
    .post(`/public/institutions/${inst.slug}/reports`)
    .set('Cookie', cookie)
    .field('categoryId', inst.categoryId)
    .field('lat', '45.75')
    .field('lng', '21.23')
    .field('altcha', await altchaPayload(server))
    .expect(201);
  const [r] = await db
    .select({ id: schema.reports.id })
    .from(schema.reports)
    .where(
      and(
        eq(schema.reports.institutionId, inst.institutionId),
        eq(schema.reports.code, res.body.code),
      ),
    );
  return r!.id;
}

/**
 * Pașii făcuți de primărie (istoricul statusurilor), direct în bază. Cu dată veche (în afara
 * celor 90 de zile ale comparației dintre primării), ca să nu încurce testele acelea.
 */
async function steps(reportId: string, pairs: Array<[string | null, string]>) {
  await db.insert(schema.reportStatusHistory).values(
    pairs.map(([fromStatus, toStatus]) => ({
      institutionId: inst.institutionId,
      reportId,
      fromStatus: fromStatus as never,
      toStatus: toStatus as never,
      createdAt: new Date(Date.now() - 400 * 86_400_000),
    })),
  );
}

const progress = async (cookie: string) =>
  (await http().get('/citizen/progress').set('Cookie', cookie).expect(200)).body;

describe('punctele din cont', () => {
  it('se adună din pașii primăriei; o sesizare redeschisă și rezolvată din nou nu dă puncte duble', async () => {
    const cookie = await account();
    expect((await progress(cookie)).points).toBe(0);
    const id = await reportFromAccount(cookie);
    expect((await progress(cookie)).points).toBe(0);
    await steps(id, [['new', 'assigned']]);
    expect((await progress(cookie)).points).toBe(10);
    await steps(id, [
      ['assigned', 'resolved'],
      ['resolved', 'in_progress'],
      ['in_progress', 'resolved'],
    ]);
    expect((await progress(cookie)).points).toBe(30);
    await db
      .update(schema.reports)
      .set({ status: 'closed', citizenFeedback: 'satisfied' })
      .where(eq(schema.reports.id, id));
    const p = await progress(cookie);
    expect(p.points).toBe(35);
    expect(p.level).toMatchObject({ key: 'spotter', next: { key: 'explorer', min: 50 } });
    expect(p.badges.find((b: { key: string }) => b.key === 'firstResolved').earned).toBe(true);
    const items = (await http().get('/citizen/history').set('Cookie', cookie).expect(200)).body;
    expect(items[0]).toMatchObject({ points: 35, pending: false });
  });

  it('o sesizare respinsă nu dă puncte', async () => {
    const cookie = await account();
    const id = await reportFromAccount(cookie);
    await steps(id, [['new', 'rejected']]);
    expect((await progress(cookie)).points).toBe(0);
  });
});
