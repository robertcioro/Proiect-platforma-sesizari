import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { makeTrackingToken } from '../src/public/tracking.js';
import { DEMO, ownerDb, sendConfirmed, sentMail, startApp } from './helpers.js';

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
const base = `/public/institutions/${DEMO.north.slug}`;

const photo = (color: string) =>
  sharp({ create: { width: 400, height: 300, channels: 3, background: color } })
    .jpeg()
    .withMetadata({ exif: { IFD0: { Make: 'TelefonSecret' } } })
    .toBuffer();

/** O sesizare trimisă și confirmată, cu poză; întoarce linkul de urmărire și ID-ul. */
async function report() {
  const res = await sendConfirmed(
    app,
    http()
      .post(`${base}/reports`)
      .field('categoryId', DEMO.north.categoryId)
      .field('lat', '45.75')
      .field('lng', '21.22')
      .attach('photo', await photo('#884400'), 'p.jpg')
      .expect(201),
  );
  const [r] = await db
    .select({ id: schema.reports.id })
    .from(schema.reports)
    .where(eq(schema.reports.code, res.body.code));
  return { token: res.body.trackingToken as string, id: r!.id, code: res.body.code as string };
}

const detail = (token: string) => http().post(`/public/track/${token}/details`);

describe('„Adaugă un detaliu” de pe pagina de urmărire', () => {
  it('text și poză: apar la autor, în panou; poza fără metadate; echipa află pe email', async () => {
    const r = await report();
    // Echipa (departamentul) are email: primește anunțul.
    const [dept] = await db
      .select({ email: schema.departments.email })
      .from(schema.departments)
      .where(eq(schema.departments.id, DEMO.north.departmentId));
    await db
      .update(schema.reports)
      .set({ departmentId: DEMO.north.departmentId, status: 'assigned' })
      .where(eq(schema.reports.id, r.id));

    await detail(r.token).field('text', 'Groapa s-a mărit după ploaie.').expect(204);
    await detail(r.token)
      .attach('photo', await photo('#224488'), 'a.jpg')
      .expect(204);

    const view = (await http().get(`/public/track/${r.token}`).expect(200)).body;
    expect(view.canAddDetail).toBe(true);
    expect(view.details).toEqual([
      { text: 'Groapa s-a mărit după ploaie.', photo: null, at: expect.any(String) },
      { text: null, photo: 1, at: expect.any(String) },
    ]);
    // Poza de la trimitere rămâne prima; cea nouă e a doua, fără datele telefonului.
    const first = await http().get(`/public/track/${r.token}/photo`).expect(200);
    const second = await http().get(`/public/track/${r.token}/photo?n=1`).expect(200);
    expect(Buffer.compare(first.body, second.body)).not.toBe(0);
    expect((await sharp(second.body).metadata()).exif).toBeUndefined();
    await http().get(`/public/track/${r.token}/photo?n=2`).expect(404);

    const notes = await db
      .select({ text: schema.reportNotes.text })
      .from(schema.reportNotes)
      .where(and(eq(schema.reportNotes.reportId, r.id), isNull(schema.reportNotes.authorUserId)));
    expect(notes.map((n) => n.text)).toContain('Groapa s-a mărit după ploaie.');
    expect(dept?.email).toBeTruthy();
    const mail = sentMail(app).lastTo(dept!.email!)!;
    expect(mail.subject).toBe(`Detaliu nou de la cetățean la sesizarea ${r.code}`);
  });

  it('gol, susținătorul, sesizarea încheiată, prea multe: refuzate', async () => {
    const r = await report();
    expect((await detail(r.token).field('text', '   ').expect(400)).body.code).toBe('detail_empty');
    // Susținătorul vede sesizarea, dar nu poate adăuga.
    const supporter = makeTrackingToken(r.id, config.trackingKey, 'supporter');
    await detail(supporter).field('text', 'Și eu').expect(404);
    expect((await http().get(`/public/track/${supporter}`).expect(200)).body).toMatchObject({
      canAddDetail: false,
      details: [],
    });
    // Fișier care nu e imagine.
    const bad = await detail(r.token).attach('photo', Buffer.from('nu e poza'), 'x.jpg');
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('invalid_photo');

    for (let i = 0; i < 10; i++) await detail(r.token).field('text', `Detaliu ${i}`).expect(204);
    expect((await detail(r.token).field('text', 'unul prea mult').expect(409)).body.code).toBe(
      'detail_limit',
    );
    // Poza de la trimitere + încă 3.
    for (let i = 0; i < 3; i++) {
      await detail(r.token)
        .attach('photo', await photo('#123456'), 'p.jpg')
        .expect(204);
    }
    await detail(r.token)
      .attach('photo', await photo('#654321'), 'p.jpg')
      .expect(409);

    await db.update(schema.reports).set({ status: 'closed' }).where(eq(schema.reports.id, r.id));
    const closed = await detail(r.token).field('text', 'după închidere');
    expect(closed.status).toBe(409);
    expect(closed.body.code).toBe('detail_not_possible');
    expect((await http().get(`/public/track/${r.token}`).expect(200)).body.canAddDetail).toBe(
      false,
    );
  });
});

describe('„Distribuie” de pe pagina de urmărire', () => {
  it('doar pentru sesizările de pe harta publică, încă deschise, cu susținerea pornită', async () => {
    const r = await report();
    const share = async (token = r.token) =>
      (await http().get(`/public/track/${token}`).expect(200)).body.shareCode;
    const set = (values: Partial<typeof schema.reports.$inferInsert>) =>
      db.update(schema.reports).set(values).where(eq(schema.reports.id, r.id));

    expect(await share()).toBeNull(); // nouă, nevalidată
    await set({ status: 'validated', isPublic: true });
    expect(await share()).toBe(r.code);
    // Și susținătorul o poate distribui mai departe.
    expect(await share(makeTrackingToken(r.id, config.trackingKey, 'supporter'))).toBe(r.code);

    await set({ isPublic: false });
    expect(await share()).toBeNull(); // ascunsă de pe hartă de operator
    await set({ isPublic: true, status: 'resolved' });
    expect(await share()).toBeNull(); // rezolvată: nu mai are sens „mă afectează”

    await set({ status: 'in_progress' });
    const features = (on: boolean) =>
      db
        .update(schema.institutions)
        .set({ features: sql`features || ${JSON.stringify({ supporters: on })}::jsonb` })
        .where(eq(schema.institutions.id, DEMO.north.institutionId));
    await features(false);
    try {
      expect(await share()).toBeNull();
    } finally {
      await features(true);
    }
    expect(await share()).toBe(r.code);
  });
});
