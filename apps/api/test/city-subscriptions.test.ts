import type { INestApplication } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CitySubscriptionsService,
  eraseCitySubscriptions,
  exportCitySubscriptions,
} from '../src/city-map/city-subscriptions.js';
import { altchaPayload, DEMO, ownerDb, sentMail, startApp } from './helpers.js';

let app: INestApplication;
let server: unknown;
let db: Db;
let closeDb: () => Promise<void>;
let service: CitySubscriptionsService;

const A = DEMO.north;
const base = `/public/institutions/${A.slug}/city-map`;
const http = () => request(server as never);
let n = 0;
const email = (tag: string) => `${tag}-${Date.now()}-${n++}@example.test`;
// Un loc doar al acestui fișier (departe de punctele altor teste).
const HERE = { lat: 45.6011, lng: 21.0011 };

async function setCityMap(on: boolean) {
  await db
    .update(schema.institutions)
    .set({ features: sql`features || ${JSON.stringify({ cityMap: on })}::jsonb` })
    .where(eq(schema.institutions.id, A.institutionId));
}

async function subscribe(to: string, over: Record<string, unknown> = {}) {
  return http()
    .post(`${base}/subscriptions`)
    .send({
      email: to,
      ...HERE,
      radiusMeters: 500,
      kinds: ['outage', 'works'],
      altcha: await altchaPayload(server),
      ...over,
    });
}

function tokenFrom(to: string, kind: 'confirma' | 'renunta') {
  const mail = [...sentMail(app).sent].reverse().find((m) => m.to === to && m.text.includes(kind));
  const m = new RegExp(`/${A.slug}/harta/anunta/${kind}/([A-Za-z0-9_-]+)`).exec(mail?.text ?? '');
  if (!m) throw new Error(`Fără link ${kind} pentru ${to}`);
  return m[1]!;
}

async function subscribed(to: string, over: Record<string, unknown> = {}) {
  expect((await subscribe(to, over)).status).toBe(202);
  await http()
    .post(`${base}/subscriptions/confirm/${tokenFrom(to, 'confirma')}`)
    .expect(200);
}

/** Un punct pe hartă (date fictive), la distanța dată (în metri, spre nord) de locul abonării. */
async function item(over: Partial<typeof schema.mapItems.$inferInsert> & { metersNorth?: number }) {
  const { metersNorth = 0, ...rest } = over;
  const [row] = await db
    .insert(schema.mapItems)
    .values({
      institutionId: A.institutionId,
      kind: 'outage',
      utility: 'water',
      title: `Fără apă ${Date.now()}-${n++}`,
      location: { x: HERE.lng, y: HERE.lat + metersNorth / 111_320 },
      ...rest,
    })
    .returning();
  return row!;
}

const mailsTo = (to: string) => sentMail(app).sent.filter((m) => m.to === to);

beforeAll(async () => {
  ({ app, server } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  service = app.get(CitySubscriptionsService);
  await setCityMap(true);
});

afterAll(async () => {
  await setCityMap(false);
  await app.close();
  await closeDb();
});

describe('„Anunță-mă” pe harta orașului', () => {
  it('abonare: confirmare pe email (cu renunțare); repetarea imediată nu mai trimite; cel mult 3', async () => {
    const to = email('abonare');
    const res = await subscribe(to.toUpperCase());
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    expect(res.body).toEqual({ ok: true, days: 365 });
    expect(mailsTo(to)).toHaveLength(1);
    expect(mailsTo(to)[0]!.text).toContain('Nu mai vreau aceste emailuri');
    expect((await subscribe(to)).status).toBe(202);
    expect(mailsTo(to)).toHaveLength(1);
    // Fără tipuri, rază prea mică, fără anti-robot: refuzate.
    expect((await subscribe(email('x'), { kinds: [] })).status).toBe(400);
    expect((await subscribe(email('x'), { radiusMeters: 10 })).status).toBe(400);
    const robot = await http()
      .post(`${base}/subscriptions`)
      .send({ email: to, ...HERE, radiusMeters: 500, kinds: ['outage'], altcha: 'x' });
    expect(robot.status).toBeGreaterThanOrEqual(400);
  });

  it('în zonă și de tipul ales: email „nou”, apoi „încheiat”, fiecare o singură dată', async () => {
    const to = email('zona');
    const pending = email('neconfirmat');
    await subscribed(to);
    expect((await subscribe(pending)).status).toBe(202);

    const inside = await item({
      metersNorth: 300,
      radiusMeters: 100,
      title: `Avarie aproape ${n}`,
    });
    await item({ metersNorth: 3000, title: `Avarie departe ${n}` });
    await item({ metersNorth: 200, kind: 'event', utility: null, title: `Eveniment ${n}` });
    await item({ metersNorth: 100, isPublic: false, title: `Ascuns ${n}` });

    await service.run(A.institutionId);
    const news = mailsTo(to).filter((m) => m.subject.includes('în zona ta'));
    expect(news.map((m) => m.subject)).toEqual([`Avarie în zona ta: ${inside.title}`]);
    expect(news[0]!.text).toContain(`/${A.slug}/harta/punct/${inside.id}`);
    expect(mailsTo(pending)).toHaveLength(1); // doar confirmarea

    await service.run(A.institutionId);
    expect(mailsTo(to).filter((m) => m.subject.includes('în zona ta'))).toHaveLength(1);

    await db
      .update(schema.mapItems)
      .set({ status: 'done', updatedAt: new Date() })
      .where(eq(schema.mapItems.id, inside.id));
    await service.run(A.institutionId);
    await service.run(A.institutionId);
    expect(mailsTo(to).filter((m) => m.subject.startsWith('S-a încheiat'))).toHaveLength(1);
  });

  it('renunțare din link; linkurile nu se confundă; altă primărie nu le recunoaște', async () => {
    const to = email('renunta');
    await subscribed(to);
    const leave = tokenFrom(to, 'renunta');
    await http().post(`${base}/subscriptions/confirm/${leave}`).expect(404);
    await http()
      .post(`/public/institutions/${DEMO.south.slug}/city-map/subscriptions/leave/${leave}`)
      .expect((r) => expect([404]).toContain(r.status));
    await http().post(`${base}/subscriptions/leave/${leave}`).expect(200);
    await item({ metersNorth: 50 });
    await service.run(A.institutionId);
    expect(mailsTo(to).filter((m) => m.subject.includes('în zona ta'))).toHaveLength(0);
  });

  it('date personale: abonările apar la export și se șterg la cerere; funcția oprită: fără emailuri', async () => {
    const to = email('gdpr');
    await subscribed(to);
    const exported = await withTenant(db, A.institutionId, (tx) =>
      exportCitySubscriptions(tx, A.institutionId, to),
    );
    expect(exported).toHaveLength(1);
    expect(exported[0]).toMatchObject({ radiusMeters: 500, kinds: ['outage', 'works'] });

    await setCityMap(false);
    await item({ metersNorth: 10 });
    await service.run(A.institutionId);
    expect(mailsTo(to).filter((m) => m.subject.includes('în zona ta'))).toHaveLength(0);
    await setCityMap(true);

    await withTenant(db, A.institutionId, (tx) => eraseCitySubscriptions(tx, A.institutionId, to));
    expect(
      await withTenant(db, A.institutionId, (tx) =>
        exportCitySubscriptions(tx, A.institutionId, to),
      ),
    ).toHaveLength(0);
  });
});
