import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { makeTrackingToken } from '../src/public/tracking.js';
import {
  citizenEmail,
  createUser,
  DEMO,
  loginFully,
  ownerDb,
  sendConfirmed,
  sentMail,
  startApp,
  supportConfirmed,
} from './helpers.js';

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

// Fiecare test are locul lui (alte teste creează sesizări în centrul orașului).
let spot = 0;
function freshSpot() {
  spot += 1;
  return { lat: 45.6 + spot * 0.01, lng: 21.1 + Math.random() * 0.05 };
}
const north = (p: { lat: number; lng: number }, m: number) => ({
  lat: p.lat + m / 111_320,
  lng: p.lng,
});

async function citizenReport(
  institution: DemoInstitution,
  at: { lat: number; lng: number },
  opts: { categoryId?: string; email?: string } = {},
) {
  const email = (opts.email ?? citizenEmail()).toLowerCase();
  const res = await sendConfirmed(
    app,
    http()
      .post(`/public/institutions/${institution.slug}/reports`)
      .field('categoryId', opts.categoryId ?? institution.categoryId)
      .field('lat', String(at.lat))
      .field('lng', String(at.lng))
      .field('description', 'Groapă mare lângă trecere')
      .expect(201),
    email,
  );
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

async function support(institution: DemoInstitution, code: string) {
  const email = citizenEmail();
  await supportConfirmed(
    app,
    http().post(`/public/institutions/${institution.slug}/reports/${code}/support`).expect(200),
    email,
  );
  return email;
}

const supportersOf = async (reportId: string) =>
  (
    await db
      .select({ email: schema.reportSupporters.email })
      .from(schema.reportSupporters)
      .where(eq(schema.reportSupporters.reportId, reportId))
  ).map((r) => r.email);

describe('posibile duplicate (pentru operator)', () => {
  it('în detaliu: aceeași categorie, sub 100 m, deschise, aceeași primărie', async () => {
    const p = freshSpot();
    const a = await citizenReport(DEMO.north, p);
    const b = await citizenReport(DEMO.north, north(p, 40));
    const otherCategory = await citizenReport(DEMO.north, p, {
      categoryId: DEMO.north.categoryId.replace(/1$/, '2'),
    });
    const far = await citizenReport(DEMO.north, north(p, 200));
    const closed = await citizenReport(DEMO.north, north(p, 10));
    await db
      .update(schema.reports)
      .set({ status: 'closed' })
      .where(eq(schema.reports.id, closed.id));
    await citizenReport(DEMO.south, p);

    const detail = (await operator.get(`/reports/${b.id}`).expect(200)).body;
    expect(detail.possibleDuplicates).toHaveLength(1);
    expect(detail.possibleDuplicates[0]).toMatchObject({
      id: a.id,
      code: a.code,
      title: 'Groapă mare lângă trecere',
      status: 'new',
      supporters: 0,
      hasPhoto: false,
    });
    expect(detail.possibleDuplicates[0].distanceM).toBeGreaterThanOrEqual(38);
    expect(detail.possibleDuplicates[0].distanceM).toBeLessThanOrEqual(42);
    expect(detail.mergedInto).toBeNull();
    const ids = detail.possibleDuplicates.map((d: { id: string }) => d.id);
    expect(ids).not.toContain(otherCategory.id);
    expect(ids).not.toContain(far.id);
  });
});

describe('îmbinarea sesizărilor', () => {
  it('duplicatul se închide; autorul și susținătorii lui urmăresc sesizarea principală', async () => {
    const p = freshSpot();
    const main = await citizenReport(DEMO.north, p);
    const dup = await citizenReport(DEMO.north, north(p, 30));
    const dupSupporter = await support(DEMO.north, dup.code);
    const mainSupporter = await support(DEMO.north, main.code);

    const res = await operator
      .post(`/reports/${dup.id}/merge`)
      .send({ intoId: main.id, expectedStatus: 'new' })
      .expect(200);
    // Răspunsul: sesizarea principală, cu susținătorii adunați.
    expect(res.body).toMatchObject({ id: main.id, supporters: 3, possibleDuplicates: [] });

    const [d] = await db.select().from(schema.reports).where(eq(schema.reports.id, dup.id));
    expect(d).toMatchObject({ status: 'closed', duplicateOf: main.id });
    expect((await supportersOf(main.id)).sort()).toEqual(
      [dup.email, dupSupporter, mainSupporter].sort(),
    );

    const dupDetail = (await operator.get(`/reports/${dup.id}`).expect(200)).body;
    expect(dupDetail.mergedInto).toEqual({ id: main.id, code: main.code });
    expect(dupDetail.history.at(-1)).toMatchObject({
      fromStatus: 'new',
      toStatus: 'closed',
      note: `Îmbinată cu ${main.code} (aceeași problemă).`,
    });

    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.action, 'report.merged'), eq(schema.auditLog.entityId, dup.id)),
      );
    expect(audit?.metadata).toMatchObject({ from: 'new', into: main.id, intoCode: main.code });

    // Emailuri: autorul și susținătorul duplicatului primesc linkul (doar pentru citit) al principalei.
    const supporterLink = makeTrackingToken(main.id, config.trackingKey, 'supporter');
    for (const to of [dup.email, dupSupporter]) {
      const mail = sentMail(app).lastTo(to)!;
      expect(mail.subject).toBe(`Sesizarea ${dup.code} a fost unită cu ${main.code}`);
      expect(mail.text).toContain(supporterLink);
    }
    // Autorul principalei nu primește nimic despre îmbinare.
    expect(sentMail(app).lastTo(main.email)!.subject).not.toContain('unită');

    // Pagina de urmărire a duplicatului: închisă, cu mesajul și linkul spre principală.
    const view = (await http().get(`/public/track/${dup.trackingToken}`).expect(200)).body;
    expect(view).toMatchObject({
      status: 'closed',
      mergedInto: { code: main.code, trackingToken: supporterLink },
    });
    expect(view.messages[0].text).toContain(`sesizarea ${main.code}`);

    // Cetățenii nu mai primesc duplicatul ca propunere.
    const near = await http()
      .get('/public/institutions/demo-nord/nearby')
      .query({ ...north(p, 30), categoryId: DEMO.north.categoryId })
      .expect(200);
    expect(near.body.map((n: { code: string }) => n.code)).toEqual([main.code]);
  });

  it('același cetățean a trimis de două ori: nu devine susținătorul propriei sesizări', async () => {
    const p = freshSpot();
    const main = await citizenReport(DEMO.north, p);
    const dup = await citizenReport(DEMO.north, north(p, 10), { email: main.email });
    await operator
      .post(`/reports/${dup.id}/merge`)
      .send({ intoId: main.id, expectedStatus: 'new' })
      .expect(200);
    expect(await supportersOf(main.id)).toEqual([]);
    const mail = sentMail(app).lastTo(main.email)!;
    expect(mail.subject).toBe(`Sesizarea ${dup.code} a fost unită cu ${main.code}`);
    expect(mail.text).toContain(main.trackingToken);
  });

  it('refuzuri: status schimbat, aceeași sesizare, deja îmbinată, închisă, altă primărie, executant', async () => {
    const p = freshSpot();
    const a = await citizenReport(DEMO.north, p);
    const b = await citizenReport(DEMO.north, north(p, 10));
    const c = await citizenReport(DEMO.north, north(p, 20));

    const merge = (id: string, intoId: string, expectedStatus = 'new') =>
      operator.post(`/reports/${id}/merge`).send({ intoId, expectedStatus });

    expect((await merge(b.id, a.id, 'validated')).body.code).toBe('stale');
    expect((await merge(b.id, b.id)).status).toBe(400);

    await merge(b.id, a.id).expect(200);
    // b e deja îmbinată: nici ca duplicat, nici ca principală.
    expect((await merge(b.id, a.id, 'closed')).body.code).toBe('merge_not_possible');
    expect((await merge(c.id, b.id)).body.code).toBe('merge_not_possible');

    await db.update(schema.reports).set({ status: 'resolved' }).where(eq(schema.reports.id, a.id));
    expect((await merge(c.id, a.id)).body.code).toBe('merge_not_possible');

    const south = await citizenReport(DEMO.south, p);
    await merge(c.id, south.id).expect(404);
    await merge(south.id, c.id).expect(404);

    const worker = await loginFully(
      server,
      await createUser(db, config, { role: 'field_worker', withTotp: true }),
    );
    await worker
      .post(`/reports/${c.id}/merge`)
      .send({ intoId: a.id, expectedStatus: 'new' })
      .expect(403);

    // Nimic nu s-a schimbat la sesizările refuzate.
    const [cc] = await db.select().from(schema.reports).where(eq(schema.reports.id, c.id));
    expect(cc).toMatchObject({ status: 'new', duplicateOf: null });
  });
});
