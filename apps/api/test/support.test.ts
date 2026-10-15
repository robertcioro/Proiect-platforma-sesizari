import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { makeTrackingToken, parseTrackingToken } from '../src/public/tracking.js';
import {
  createUser,
  DEMO,
  loginFully,
  ownerDb,
  sentMail,
  startApp,
  verifiedEmail,
} from './helpers.js';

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

const http = () => request(server as never);

// Fiecare test lucrează într-un loc propriu (alte teste creează sesizări în centrul orașului).
let spot = 0;
function freshSpot() {
  spot += 1;
  return { lat: 45.8 + spot * 0.01, lng: 21.3 + Math.random() * 0.05 };
}
/** Un punct la ~`m` metri spre nord. */
const north = (p: { lat: number; lng: number }, m: number) => ({
  lat: p.lat + m / 111_320,
  lng: p.lng,
});

async function citizenReport(
  institution: DemoInstitution,
  at: { lat: number; lng: number },
  opts: { categoryId?: string; email?: string } = {},
) {
  const { email, token } = await verifiedEmail(db, institution, opts.email);
  const photo = await sharp({
    create: { width: 200, height: 150, channels: 3, background: '#808080' },
  })
    .jpeg()
    .toBuffer();
  const res = await http()
    .post(`/public/institutions/${institution.slug}/reports`)
    .field('categoryId', opts.categoryId ?? institution.categoryId)
    .field('lat', String(at.lat))
    .field('lng', String(at.lng))
    .field('address', 'Lângă blocul autorului, ap. 12')
    .field('description', 'Text scris de autor, cu numele lui: Ion Popescu')
    .field('emailToken', token)
    .attach('photo', photo, { filename: 'p.jpg', contentType: 'image/jpeg' })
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
  return { id: r!.id, code: res.body.code as string, email, trackingToken: res.body.trackingToken };
}

function nearby(
  institution: DemoInstitution,
  at: { lat: number; lng: number },
  categoryId?: string,
) {
  return http()
    .get(`/public/institutions/${institution.slug}/nearby`)
    .query({ lat: at.lat, lng: at.lng, categoryId: categoryId ?? institution.categoryId });
}

async function supportAs(institution: DemoInstitution, code: string, email?: string) {
  const v = await verifiedEmail(db, institution, email);
  const res = await http()
    .post(`/public/institutions/${institution.slug}/reports/${code}/support`)
    .send({ emailToken: v.token });
  return { res, email: v.email };
}

async function operatorAgent(institution: DemoInstitution = DEMO.north) {
  return loginFully(server, await createUser(db, config, { institution, withTotp: true }));
}

describe('sesizări din apropiere', () => {
  it('găsește sesizarea deschisă din aceeași categorie la ~30 m, fără date personale', async () => {
    const p = freshSpot();
    const r = await citizenReport(DEMO.north, p);
    const res = await nearby(DEMO.north, north(p, 30)).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({
      code: r.code,
      title: 'Drumuri',
      status: 'new',
      supporters: 0,
    });
    expect(res.body[0].distanceM).toBeGreaterThanOrEqual(25);
    expect(res.body[0].distanceM).toBeLessThanOrEqual(35);
    expect(Object.keys(res.body[0]).sort()).toEqual([
      'code',
      'createdAt',
      'distanceM',
      'status',
      'supporters',
      'title',
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(/Popescu|blocul|example\.test/);
  });

  it('nu propune: altă categorie, peste 50 m, sesizări rezolvate sau vechi', async () => {
    const p = freshSpot();
    const r = await citizenReport(DEMO.north, p);
    const otherCategory = DEMO.north.categoryId.replace(/1$/, '2');
    await nearby(DEMO.north, p, otherCategory).expect(200, []);
    await nearby(DEMO.north, north(p, 80)).expect(200, []);

    await db
      .update(schema.reports)
      .set({ createdAt: new Date(Date.now() - 61 * 86_400_000) })
      .where(eq(schema.reports.id, r.id));
    await nearby(DEMO.north, p).expect(200, []);

    const q = freshSpot();
    const s = await citizenReport(DEMO.north, q);
    await db.update(schema.reports).set({ status: 'resolved' }).where(eq(schema.reports.id, s.id));
    await nearby(DEMO.north, q).expect(200, []);
  });

  it('o primărie nu vede sesizările alteia, chiar în același loc', async () => {
    const p = freshSpot();
    await citizenReport(DEMO.north, p);
    await nearby(DEMO.south, p).expect(200, []);
  });

  it('parametri invalizi → 400 (în afara României, categorie lipsă)', async () => {
    await nearby(DEMO.north, { lat: 48.85, lng: 2.35 }).expect(400);
    await http()
      .get('/public/institutions/demo-nord/nearby')
      .query({ lat: 45.75, lng: 21.22 })
      .expect(400);
  });
});

describe('susținerea unei sesizări', () => {
  it('emailul confirmat devine susținător o singură dată; primește link doar pentru citit', async () => {
    const r = await citizenReport(DEMO.north, freshSpot());
    const first = await supportAs(DEMO.north, r.code);
    expect(first.res.status).toBe(200);
    expect(first.res.body).toMatchObject({ code: r.code, alreadySupported: false });
    expect(parseTrackingToken(first.res.body.trackingToken, config.trackingKey)).toEqual({
      reportId: r.id,
      viewer: 'supporter',
    });
    const mail = sentMail(app).lastTo(first.email)!;
    expect(mail.subject).toBe(`Ai susținut sesizarea ${r.code}`);
    expect(mail.text).toContain(`/demo-nord/urmarire/${first.res.body.trackingToken}`);

    // Același email, a doua oară: nu se numără din nou.
    const again = await supportAs(DEMO.north, r.code, first.email);
    expect(again.res.body).toMatchObject({ alreadySupported: true });
    await supportAs(DEMO.north, r.code);

    const rows = await db
      .select()
      .from(schema.reportSupporters)
      .where(eq(schema.reportSupporters.reportId, r.id));
    expect(rows).toHaveLength(2);

    // Personalul vede doar numărul, nu și emailurile.
    const agent = await operatorAgent();
    const detail = (await agent.get(`/reports/${r.id}`).expect(200)).body;
    expect(detail.supporters).toBe(2);
    expect(JSON.stringify(detail)).not.toContain(first.email);
    const list = (await agent.get(`/reports?q=${r.code}`).expect(200)).body;
    expect(list[0]).toMatchObject({ code: r.code, supporters: 2 });
  });

  it('linkul susținătorului: fără poza, adresa și textul autorului; nu poate da părerea', async () => {
    const r = await citizenReport(DEMO.north, freshSpot());
    const { res } = await supportAs(DEMO.north, r.code);
    const token = res.body.trackingToken as string;

    const view = (await http().get(`/public/track/${token}`).expect(200)).body;
    expect(view).toMatchObject({
      code: r.code,
      viewer: 'supporter',
      supporters: 1,
      hasPhoto: false,
      address: null,
      canGiveFeedback: false,
    });
    expect(JSON.stringify(view)).not.toMatch(/Popescu|blocul/);
    await http().get(`/public/track/${token}/photo`).expect(404);

    // Autorul vede în continuare tot.
    const own = (await http().get(`/public/track/${r.trackingToken}`).expect(200)).body;
    expect(own).toMatchObject({ viewer: 'reporter', hasPhoto: true, supporters: 1 });
    await http().get(`/public/track/${r.trackingToken}/photo`).expect(200);

    // După rezolvare, doar autorul poate confirma sau redeschide.
    await db.update(schema.reports).set({ status: 'resolved' }).where(eq(schema.reports.id, r.id));
    await http().post(`/public/track/${token}/feedback`).send({ satisfied: true }).expect(404);
    const [after] = await db
      .select({ status: schema.reports.status })
      .from(schema.reports)
      .where(eq(schema.reports.id, r.id));
    expect(after!.status).toBe('resolved');
    await http()
      .post(`/public/track/${r.trackingToken}/feedback`)
      .send({ satisfied: true })
      .expect(204);
  });

  it('linkul autorului și al susținătorului sunt diferite și nu pot fi confundate', () => {
    const id = '00000000-0000-4000-8000-0000000000aa';
    const reporter = makeTrackingToken(id, config.trackingKey);
    const supporter = makeTrackingToken(id, config.trackingKey, 'supporter');
    expect(reporter).not.toBe(supporter);
    expect(parseTrackingToken(reporter, config.trackingKey)?.viewer).toBe('reporter');
    expect(parseTrackingToken(supporter, config.trackingKey)?.viewer).toBe('supporter');
    expect(parseTrackingToken(supporter.slice(0, -2) + 'AA', config.trackingKey)).toBeNull();
  });

  it('autorul care „susține” propria sesizare primește linkul lui obișnuit', async () => {
    const r = await citizenReport(DEMO.north, freshSpot());
    const { res } = await supportAs(DEMO.north, r.code, r.email);
    expect(res.status).toBe(200);
    expect(res.body.trackingToken).toBe(r.trackingToken);
    const rows = await db
      .select()
      .from(schema.reportSupporters)
      .where(eq(schema.reportSupporters.reportId, r.id));
    expect(rows).toHaveLength(0);
  });

  it('sesizare închisă → 409; număr inexistent → 404; email confirmat la altă primărie → 400', async () => {
    const r = await citizenReport(DEMO.north, freshSpot());
    await db.update(schema.reports).set({ status: 'closed' }).where(eq(schema.reports.id, r.id));
    expect((await supportAs(DEMO.north, r.code)).res.status).toBe(409);
    expect((await supportAs(DEMO.north, 'SZ-2020-999999')).res.status).toBe(404);

    const open = await citizenReport(DEMO.north, freshSpot());
    const southEmail = await verifiedEmail(db, DEMO.south);
    await http()
      .post(`/public/institutions/demo-nord/reports/${open.code}/support`)
      .send({ emailToken: southEmail.token })
      .expect(400);
    // Același număr prin altă primărie: se caută doar la acea primărie.
    const viaSouth = await supportAs(DEMO.south, open.code);
    expect([404, 409]).toContain(viaSouth.res.status);
    const rows = await db
      .select()
      .from(schema.reportSupporters)
      .where(eq(schema.reportSupporters.reportId, open.id));
    expect(rows).toHaveLength(0);
  });

  it('la schimbarea statusului, susținătorii primesc email cu linkul lor (nu cu al autorului)', async () => {
    const r = await citizenReport(DEMO.north, freshSpot());
    const { res, email } = await supportAs(DEMO.north, r.code);
    const agent = await operatorAgent();
    await agent
      .post(`/reports/${r.id}/actions`)
      .send({ type: 'validate', expectedStatus: 'new' })
      .expect(200);

    const mail = sentMail(app).lastTo(email)!;
    expect(mail.subject).toBe(`Sesizarea ${r.code} a fost validată`);
    expect(mail.text).toContain(`Primești acest mesaj pentru că ai susținut sesizarea ${r.code}.`);
    expect(mail.text).toContain(res.body.trackingToken);
    expect(mail.text).not.toContain(r.trackingToken);
    const own = sentMail(app).lastTo(r.email)!;
    expect(own.text).toContain(r.trackingToken);
    expect(own.text).not.toContain('ai susținut');
  });
});
