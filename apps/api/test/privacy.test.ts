import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { PrivacyService } from '../src/privacy/privacy.service.js';
import type { FileStorage } from '../src/storage/storage.js';
import { STORAGE } from '../src/tokens.js';
import {
  createUser,
  DEMO,
  loginFully,
  ownerDb,
  sendConfirmed,
  startApp,
  supportConfirmed,
} from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;
let admin: Awaited<ReturnType<typeof loginFully>>;

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  admin = await loginFully(server, await createUser(db, config, { role: 'admin', withTotp: true }));
});

afterAll(async () => {
  await admin.put('/admin/privacy').send({ dpoName: null, dpoEmail: null, retentionMonths: 24 });
  await app.close();
  await closeDb();
});

const http = () => request(server as never);
const unique = (tag: string) =>
  `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`;

async function citizenReport(institution: DemoInstitution, email: string) {
  const photo = await sharp({
    create: { width: 200, height: 150, channels: 3, background: '#808080' },
  })
    .jpeg()
    .toBuffer();
  const res = await sendConfirmed(
    app,
    http()
      .post(`/public/institutions/${institution.slug}/reports`)
      .field('categoryId', institution.categoryId)
      .field('lat', '45.75')
      .field('lng', '21.22')
      .field('description', 'Sunt Ana Pop, locuiesc la nr. 5')
      .field('address', 'Str. Florilor 5, ap. 2')
      .field('name', 'Ana Pop')
      .attach('photo', photo, { filename: 'p.jpg', contentType: 'image/jpeg' })
      .expect(201),
    email,
  );
  const [r] = await db
    .select()
    .from(schema.reports)
    .where(
      and(
        eq(schema.reports.code, res.body.code),
        eq(schema.reports.institutionId, institution.institutionId),
      ),
    );
  return { ...r!, trackingToken: res.body.trackingToken as string };
}

describe('setările privind datele personale', () => {
  it('implicit 2 ani; adminul le schimbă; apar public; doar adminul are acces', async () => {
    await admin.put('/admin/privacy').send({ dpoName: null, dpoEmail: null, retentionMonths: 24 });
    expect((await admin.get('/admin/privacy').expect(200)).body).toEqual({
      dpoName: null,
      dpoEmail: null,
      retentionMonths: 24,
    });
    await admin
      .put('/admin/privacy')
      .send({ dpoName: 'Ion DPO', dpoEmail: 'nu-e-email', retentionMonths: 24 })
      .expect(400);
    await admin
      .put('/admin/privacy')
      .send({ dpoName: 'Ion DPO', dpoEmail: 'dpo@primarie.example.test', retentionMonths: 3 })
      .expect(400);
    await admin
      .put('/admin/privacy')
      .send({ dpoName: 'Ion DPO', dpoEmail: 'dpo@primarie.example.test', retentionMonths: 36 })
      .expect(200);
    const page = (await http().get('/public/institutions/demo-nord').expect(200)).body;
    expect(page.privacy).toEqual({
      dpoName: 'Ion DPO',
      dpoEmail: 'dpo@primarie.example.test',
      retentionMonths: 36,
    });
    const operator = await loginFully(server, await createUser(db, config, { withTotp: true }));
    await operator.get('/admin/privacy').expect(403);
    await operator.post('/admin/privacy/erase').send({ email: 'x@example.test' }).expect(403);
  });
});

describe('cererile cetățenilor', () => {
  it('acces: căutare și export cu tot ce știm despre email; jurnal fără adresa întreagă', async () => {
    const email = unique('acces');
    const r = await citizenReport(DEMO.north, email);
    const found = (await admin.post('/admin/privacy/lookup').send({ email }).expect(200)).body;
    expect(found.reports.map((x: { code: string }) => x.code)).toEqual([r.code]);

    const res = await admin
      .post('/admin/privacy/export')
      .send({ email: email.toUpperCase() })
      .expect(200);
    expect(res.headers['content-disposition']).toContain('date-personale.json');
    expect(res.body.reports[0]).toMatchObject({
      code: r.code,
      description: 'Sunt Ana Pop, locuiesc la nr. 5',
      address: 'Str. Florilor 5, ap. 2',
      name: 'Ana Pop',
      photos: 1,
    });

    const [entry] = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, 'privacy.data_exported'))
      .orderBy(schema.auditLog.id);
    expect(JSON.stringify(entry!.metadata)).not.toContain(email.split('@')[0]);
  });

  it('ștergere: emailul, textul, adresa, poza, comentariile și susținerile dispar; sesizarea rămâne', async () => {
    const email = unique('stergere');
    const r = await citizenReport(DEMO.north, email);
    const other = await citizenReport(DEMO.north, unique('altcineva'));
    // Susține altă sesizare și scrie un comentariu; personalul are și el o notiță.
    await supportConfirmed(
      app,
      http().post(`/public/institutions/demo-nord/reports/${other.code}/support`).expect(200),
      email,
    );
    await db.insert(schema.reportNotes).values([
      {
        institutionId: DEMO.north.institutionId,
        reportId: r.id,
        authorUserId: null,
        text: 'nemulțumit',
      },
    ]);
    const [photo] = await db
      .select()
      .from(schema.attachments)
      .where(eq(schema.attachments.reportId, r.id));
    const storage = app.get<FileStorage>(STORAGE);
    await storage.get(photo!.storageKey); // există

    // Același email la altă primărie: nu se atinge.
    const south = await citizenReport(DEMO.south, email);

    const res = await admin.post('/admin/privacy/erase').send({ email }).expect(200);
    expect(res.body).toEqual({ reports: 1, supported: 1, appointments: 0, photos: 1 });

    const [after] = await db.select().from(schema.reports).where(eq(schema.reports.id, r.id));
    expect(after).toMatchObject({
      reporterEmail: null,
      reporterName: null,
      description: null,
      addressText: null,
    });
    expect(after!.personalDataRemovedAt).not.toBeNull();
    expect(
      await db.select().from(schema.attachments).where(eq(schema.attachments.reportId, r.id)),
    ).toEqual([]);
    await expect(storage.get(photo!.storageKey)).rejects.toThrow();
    expect(
      await db.select().from(schema.reportNotes).where(eq(schema.reportNotes.reportId, r.id)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(schema.reportSupporters)
        .where(eq(schema.reportSupporters.email, email)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(schema.emailVerifications)
        .where(
          and(
            eq(schema.emailVerifications.email, email),
            eq(schema.emailVerifications.institutionId, DEMO.north.institutionId),
          ),
        ),
    ).toEqual([]);

    // Sesizarea rămâne (anonimă); pagina de urmărire merge, fără poză.
    const view = (await http().get(`/public/track/${r.trackingToken}`).expect(200)).body;
    expect(view).toMatchObject({ code: r.code, hasPhoto: false });

    const [southAfter] = await db
      .select()
      .from(schema.reports)
      .where(eq(schema.reports.id, south.id));
    expect(southAfter!.reporterEmail).toBe(email);
  });
});

describe('ștergerea automată (perioada de păstrare)', () => {
  it('după perioada aleasă de la închidere: emailul și susținerile dispar; restul rămâne', async () => {
    await admin.put('/admin/privacy').send({ dpoName: null, dpoEmail: null, retentionMonths: 12 });
    const old = await citizenReport(DEMO.north, unique('vechi'));
    const recent = await citizenReport(DEMO.north, unique('recent'));
    const openOld = await citizenReport(DEMO.north, unique('deschisa'));
    const monthsAgo = (m: number) => {
      const d = new Date();
      d.setMonth(d.getMonth() - m);
      return d;
    };
    await db
      .update(schema.reports)
      .set({ status: 'closed', updatedAt: monthsAgo(13) })
      .where(eq(schema.reports.id, old.id));
    await db
      .update(schema.reports)
      .set({ status: 'closed', updatedAt: monthsAgo(11) })
      .where(eq(schema.reports.id, recent.id));
    await db
      .update(schema.reports)
      .set({ updatedAt: monthsAgo(30) })
      .where(eq(schema.reports.id, openOld.id));
    await db.insert(schema.reportSupporters).values({
      institutionId: DEMO.north.institutionId,
      reportId: old.id,
      email: unique('sustinator-vechi'),
    });

    const n = await app.get(PrivacyService).cleanup(DEMO.north.institutionId);
    expect(n).toBeGreaterThanOrEqual(1);

    const get = async (id: string) =>
      (await db.select().from(schema.reports).where(eq(schema.reports.id, id)))[0]!;
    expect(await get(old.id)).toMatchObject({ reporterEmail: null, reporterName: null });
    expect((await get(recent.id)).reporterName).toBe('Ana Pop');
    expect((await get(old.id)).description).toBe('Sunt Ana Pop, locuiesc la nr. 5');
    expect((await get(recent.id)).reporterEmail).not.toBeNull();
    expect((await get(openOld.id)).reporterEmail).not.toBeNull();
    expect(
      await db
        .select()
        .from(schema.reportSupporters)
        .where(eq(schema.reportSupporters.reportId, old.id)),
    ).toEqual([]);
  });

  it('datele tehnice vechi: codurile de confirmare (30 de zile) și emailurile trimise (90 de zile)', async () => {
    const email = unique('tehnic');
    await db.insert(schema.emailVerifications).values({
      institutionId: DEMO.north.institutionId,
      email,
      codeHash: 'test',
      expiresAt: new Date(Date.now() + 600_000),
    });
    await db
      .update(schema.emailVerifications)
      .set({ createdAt: new Date(Date.now() - 31 * 86_400_000) })
      .where(eq(schema.emailVerifications.email, email));
    await db.insert(schema.notifications).values({
      institutionId: DEMO.north.institutionId,
      kind: 'test',
      recipient: email,
      status: 'sent',
      createdAt: new Date(Date.now() - 91 * 86_400_000),
    });
    await app.get(PrivacyService).cleanup(DEMO.north.institutionId);
    expect(
      await db
        .select()
        .from(schema.emailVerifications)
        .where(eq(schema.emailVerifications.email, email)),
    ).toEqual([]);
    expect(
      await db.select().from(schema.notifications).where(eq(schema.notifications.recipient, email)),
    ).toEqual([]);
  });
});
