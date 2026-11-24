import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import {
  altchaPayload,
  citizenEmail,
  confirmFromMail,
  createUser,
  DEMO,
  loginFully,
  ownerDb,
  startApp,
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

async function loginAs(role: 'operator' | 'field_worker' | 'admin', institution: DemoInstitution) {
  const user = await createUser(db, config, { role, institution, withTotp: true });
  return loginFully(server, user);
}

/** Trimite o sesizare prin portalul public și întoarce ID-ul ei. */
async function citizenReport(institution: DemoInstitution, withPhoto = true) {
  const email = citizenEmail();
  const req = request(server as never)
    .post(`/public/institutions/${institution.slug}/reports`)
    .field('categoryId', institution.categoryId)
    .field('lat', '45.75')
    .field('lng', '21.22')
    .field('email', email)
    .field('name', 'Maria Ionescu')
    .field('altcha', await altchaPayload(server));
  if (withPhoto) {
    const photo = await sharp({
      create: { width: 400, height: 300, channels: 3, background: '#808080' },
    })
      .jpeg()
      .toBuffer();
    req.attach('photo', photo, { filename: 'p.jpg', contentType: 'image/jpeg' });
  }
  const res = await req.expect(201);
  await confirmFromMail(app, email);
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

describe('sesizările pentru personal', () => {
  it('fără autentificare → 401', async () => {
    await request(server as never)
      .get('/reports')
      .expect(401);
  });

  it('operatorul vede sesizările primăriei lui, nu și pe ale altora', async () => {
    const north = await citizenReport(DEMO.north);
    const south = await citizenReport(DEMO.south);
    const agent = await loginAs('operator', DEMO.north);

    const res = await agent.get('/reports').expect(200);
    const ids = res.body.map((r: { id: string }) => r.id);
    expect(ids).toContain(north.id);
    expect(ids).not.toContain(south.id);

    const item = res.body.find((r: { id: string }) => r.id === north.id);
    expect(item).toMatchObject({
      status: 'new',
      category: { name: 'Drumuri' },
      location: { lat: 45.75, lng: 21.22 },
      isOverdue: false,
      photoCount: 1,
    });
    // Emailul cetățeanului nu apare în listă (doar în detaliu, când e nevoie).
    expect(item).not.toHaveProperty('reporterEmail');
  });

  it('executantul nu are acces la lista generală (403)', async () => {
    const agent = await loginAs('field_worker', DEMO.north);
    await agent.get('/reports').expect(403);
  });

  it('detaliul conține emailul, numele și pozele; altă primărie primește 404', async () => {
    const { id } = await citizenReport(DEMO.north);
    const north = await loginAs('operator', DEMO.north);
    const res = await north.get(`/reports/${id}`).expect(200);
    expect(res.body.reporterEmail).toMatch(/^cetatean-.*@example\.test$/);
    expect(res.body.reporterName).toBe('Maria Ionescu');
    // Termenul legal: 30 de zile de la confirmare, ca pe pagina cetățeanului.
    const legal = new Date(res.body.legalDueAt).getTime();
    expect(legal - Date.now()).toBeGreaterThan(29.9 * 86_400_000);
    expect(legal - Date.now()).toBeLessThanOrEqual(30 * 86_400_000);
    expect(res.body.attachments).toHaveLength(1);

    const south = await loginAs('admin', DEMO.south);
    await south.get(`/reports/${id}`).expect(404);
  });

  it('poza se descarcă doar de personalul primăriei, fără cache', async () => {
    const { id } = await citizenReport(DEMO.north);
    const north = await loginAs('operator', DEMO.north);
    const detail = await north.get(`/reports/${id}`).expect(200);
    const attachmentId = detail.body.attachments[0].id;

    const file = await north.get(`/reports/${id}/attachments/${attachmentId}`).expect(200);
    expect(file.headers['content-type']).toBe('image/jpeg');
    expect(file.headers['cache-control']).toBe('private, no-store');
    expect((await sharp(file.body as Buffer).metadata()).format).toBe('jpeg');

    const south = await loginAs('operator', DEMO.south);
    await south.get(`/reports/${id}/attachments/${attachmentId}`).expect(404);
  });

  it('o sesizare cu termenul trecut apare ca depășită', async () => {
    const { id } = await citizenReport(DEMO.north, false);
    await db
      .update(schema.reports)
      .set({ dueAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.reports.id, id));
    const agent = await loginAs('operator', DEMO.north);
    const res = await agent.get('/reports').expect(200);
    expect(res.body.find((r: { id: string }) => r.id === id).isOverdue).toBe(true);
  });

  it('filtre: „De validat”, „Termen depășit” și căutare după număr sau adresă', async () => {
    const overdue = await citizenReport(DEMO.south, false);
    // Adresă unică: alte teste (care rulează în paralel) creează și ele sesizări cu adrese.
    const street = `Zambilelor${Math.random().toString(36).slice(2, 8)}`;
    await db
      .update(schema.reports)
      .set({ dueAt: new Date(Date.now() - 60_000), addressText: `Strada ${street} 27` })
      .where(eq(schema.reports.id, overdue.id));
    const fresh = await citizenReport(DEMO.south, false);
    const agent = await loginAs('operator', DEMO.south);

    const ids = async (query: string) =>
      (await agent.get(`/reports?${query}`).expect(200)).body.map((r: { id: string }) => r.id);

    expect(await ids('filter=overdue')).toContain(overdue.id);
    expect(await ids('filter=overdue')).not.toContain(fresh.id);
    expect(await ids('filter=new')).toEqual(expect.arrayContaining([overdue.id, fresh.id]));
    expect(await ids(`q=${encodeURIComponent(fresh.code)}`)).toEqual([fresh.id]);
    expect(await ids(`q=${street.toLowerCase()}`)).toEqual([overdue.id]);
    // Caracterele speciale din căutare nu sunt interpretate ca „orice”.
    expect(await ids('q=%25')).toEqual([]);
    await agent.get('/reports?filter=altceva').expect(400);
  });

  it('cifrele din panou numără doar sesizările primăriei proprii', async () => {
    const agent = await loginAs('admin', DEMO.north);
    const before = (await agent.get('/reports/stats').expect(200)).body;
    await citizenReport(DEMO.north, false);
    await citizenReport(DEMO.south, false);
    const after = (await agent.get('/reports/stats').expect(200)).body;
    expect(after.newToday).toBe(before.newToday + 1);
    expect(after.toValidate).toBe(before.toValidate + 1);
    expect(Object.keys(after).sort()).toEqual([
      'avgResolutionDays',
      'inProgress',
      'last7',
      'newToday',
      'overdue',
      'toValidate',
    ]);
    // Mini-graficele: 7 zile, ultima = azi (aceeași cifră ca „Noi azi”).
    expect(after.last7.received).toHaveLength(7);
    expect(after.last7.resolved).toHaveLength(7);
    expect(after.last7.received[6]).toBe(after.newToday);
  });

  it('numele e opțional, dar cel mult 100 de caractere; nu apare pe harta publică', async () => {
    await request(server as never)
      .post(`/public/institutions/${DEMO.north.slug}/reports`)
      .field('categoryId', DEMO.north.categoryId)
      .field('lat', '45.75')
      .field('lng', '21.22')
      .field('email', citizenEmail())
      .field('name', 'a'.repeat(101))
      .field('altcha', await altchaPayload(server))
      .expect(400);
    const map = await request(server as never)
      .get(`/public/institutions/${DEMO.north.slug}/map?state=all`)
      .expect(200);
    expect(JSON.stringify(map.body)).not.toContain('Maria Ionescu');
  });

  it('ID invalid → 400', async () => {
    const agent = await loginAs('operator', DEMO.north);
    await agent.get('/reports/nu-e-uuid').expect(400);
  });
});
