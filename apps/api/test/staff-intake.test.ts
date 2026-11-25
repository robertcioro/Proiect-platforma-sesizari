import type { INestApplication } from '@nestjs/common';
import { hashPassword, schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { and, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { PrivacyService } from '../src/privacy/privacy.service.js';
import { normalizePhone } from '../src/reports/phone.js';
import {
  citizenEmail,
  createUser,
  DEMO,
  loginFully,
  ownerDb,
  sentMail,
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
  return { agent: await loginFully(server, user), userId: user.id };
}

type Agent = Awaited<ReturnType<typeof loginAs>>['agent'];

function post(agent: Agent, fields: Record<string, string>) {
  const req = agent.post('/reports');
  for (const [k, v] of Object.entries(fields)) req.field(k, v);
  return req;
}

const base = (institution: DemoInstitution) => ({
  categoryId: institution.categoryId,
  lat: '45.75',
  lng: '21.22',
});

describe('normalizePhone', () => {
  it('păstrează doar cifrele (și „+” la început); refuză ce nu e număr', () => {
    expect(normalizePhone('0721 234 567')).toBe('0721234567');
    expect(normalizePhone('+40 (721) 234-567')).toBe('+40721234567');
    expect(normalizePhone('0256.123.456')).toBe('0256123456');
    expect(normalizePhone('12345')).toBeNull();
    expect(normalizePhone('0721abc567')).toBeNull();
  });
});

describe('sesizare primită de funcționar (telefon, ghișeu, hârtie, email)', () => {
  it('operatorul o introduce: înregistrată pe loc, cu calea și autorul; cetățeanul primește emailul', async () => {
    const { agent, userId } = await loginAs('operator', DEMO.north);
    const email = citizenEmail('telefon');
    const res = await post(agent, {
      ...base(DEMO.north),
      channel: 'phone',
      description: 'A sunat: stâlp căzut pe Str. Morii',
      address: 'Str. Morii 7',
      name: 'Ion Telefon',
      phone: '0721 234 567',
      email: email.toUpperCase(),
    }).expect(201);
    expect(res.body.code).toMatch(/^SZ-\d{4}-\d{6}$/);
    expect(res.body.trackingToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const detail = (await agent.get(`/reports/${res.body.id}`).expect(200)).body;
    expect(detail).toMatchObject({
      status: 'new',
      channel: 'phone',
      createdBy: { name: 'Utilizator Test' },
      reporterName: 'Ion Telefon',
      reporterPhone: '0721234567',
      reporterEmail: email.toLowerCase(),
      unconfirmed: false,
    });
    expect(detail.legalDueAt).not.toBeNull();
    expect(detail.history[0]).toMatchObject({ toStatus: 'new', actorName: 'Utilizator Test' });

    // Emailul „a fost primită”, cu linkul de urmărire (fără cererea de confirmare).
    const mail = sentMail(app).lastTo(email.toLowerCase())!;
    expect(mail.subject).toContain('a fost primită');
    expect(mail.text).toContain('/demo-nord/urmarire/');

    // Lista arată calea; jurnalul: cine și pe ce cale, fără datele cetățeanului.
    const list = (await agent.get(`/reports?q=${res.body.code}`).expect(200)).body;
    expect(list[0]).toMatchObject({ code: res.body.code, channel: 'phone' });
    const [entry] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.action, 'report.created_by_staff'),
          eq(schema.auditLog.entityId, res.body.id),
        ),
      );
    expect(entry).toMatchObject({ actorUserId: userId });
    expect(entry!.metadata).toMatchObject({ channel: 'phone', withEmail: true, withPhone: true });
    const audit = JSON.stringify(entry!.metadata);
    expect(audit).not.toContain('Ion Telefon');
    expect(audit).not.toContain('0721');
    expect(audit).not.toContain(email.split('@')[0]);
  });

  it('fără date de contact (ghișeu): merge; nu se respinge automat după 72 de ore', async () => {
    const { agent } = await loginAs('admin', DEMO.north);
    const photo = await sharp({
      create: { width: 600, height: 400, channels: 3, background: '#998877' },
    })
      .jpeg()
      .toBuffer();
    const res = await post(agent, { ...base(DEMO.north), channel: 'paper' })
      .attach('photo', photo, { filename: 'scan.jpg', contentType: 'image/jpeg' })
      .expect(201);
    await db
      .update(schema.reports)
      .set({ createdAt: sql`now() - interval '80 hours'` })
      .where(eq(schema.reports.id, res.body.id));
    await app.get(PrivacyService).rejectUnconfirmed(DEMO.north.institutionId);
    const detail = (await agent.get(`/reports/${res.body.id}`).expect(200)).body;
    expect(detail).toMatchObject({ status: 'new', channel: 'paper', reporterEmail: null });
    expect(detail.attachments).toHaveLength(1);
  });

  it('echipa din teren nu poate; categoria altei primării, telefonul greșit, locul din afara țării: refuzate', async () => {
    const field = await loginAs('field_worker', DEMO.north);
    await post(field.agent, { ...base(DEMO.north), channel: 'phone' }).expect(403);

    const { agent } = await loginAs('operator', DEMO.north);
    const bad = await post(agent, { ...base(DEMO.south), channel: 'phone' }).expect(400);
    expect(bad.body.code).toBe('invalid_category');
    const phone = await post(agent, {
      ...base(DEMO.north),
      channel: 'phone',
      phone: '12-ab',
    }).expect(400);
    expect(phone.body.code).toBe('invalid_phone');
    await post(agent, { ...base(DEMO.north), channel: 'online' }).expect(400);
    await post(agent, { ...base(DEMO.north), channel: 'phone', lat: '48.85', lng: '2.35' }).expect(
      400,
    );
  });

  it('dovada de înregistrare: numărul, termenul legal, linkul de urmărire; nu și pentru cele din portal', async () => {
    const { agent } = await loginAs('operator', DEMO.north);
    const res = await post(agent, {
      ...base(DEMO.north),
      channel: 'counter',
      address: 'Ghișeul 2',
    }).expect(201);
    const receipt = (await agent.get(`/reports/${res.body.id}/receipt`).expect(200)).body;
    expect(receipt).toMatchObject({
      code: res.body.code,
      channel: 'counter',
      address: 'Ghișeul 2',
      category: 'Drumuri',
    });
    expect(receipt.trackingUrl).toContain(`/demo-nord/urmarire/${res.body.trackingToken}`);
    const days = (Date.parse(receipt.legalDueAt) - Date.parse(receipt.createdAt)) / 86_400_000;
    expect(days).toBe(30);

    // O sesizare din portal: linkul ei de urmărire rămâne doar al cetățeanului.
    const [online] = await db
      .insert(schema.reports)
      .values({
        institutionId: DEMO.north.institutionId,
        code: `SZ-T-${Date.now()}`,
        categoryId: DEMO.north.categoryId,
        location: { x: 21.22, y: 45.75 },
        dueAt: new Date(),
      })
      .returning({ id: schema.reports.id });
    await agent.get(`/reports/${online!.id}/receipt`).expect(404);
    const south = await loginAs('operator', DEMO.south);
    await south.agent.get(`/reports/${res.body.id}/receipt`).expect(404);
  });

  it('date personale după telefon: căutare, export, ștergere (jurnal doar cu ultimele cifre)', async () => {
    const { agent } = await loginAs('admin', DEMO.north);
    const phone = `07${String(Date.now()).slice(-8)}`;
    const res = await post(agent, {
      ...base(DEMO.north),
      channel: 'phone',
      description: 'Sună des pentru același stâlp',
      name: 'Maria Telefon',
      phone,
    }).expect(201);

    const pretty = `${phone.slice(0, 4)} ${phone.slice(4, 7)} ${phone.slice(7)}`;
    const found = (await agent.post('/admin/privacy/lookup').send({ phone: pretty }).expect(200))
      .body;
    expect(found.reports.map((r: { code: string }) => r.code)).toEqual([res.body.code]);
    const exported = (await agent.post('/admin/privacy/export').send({ phone }).expect(200)).body;
    expect(exported.reports[0]).toMatchObject({ name: 'Maria Telefon', phone });
    expect(exported.appointments).toEqual([]);

    await agent.post('/admin/privacy/lookup').send({}).expect(400);
    const bad = await agent.post('/admin/privacy/lookup').send({ phone: 'abc' }).expect(400);
    expect(bad.body.code).toBe('invalid_phone');

    const erased = (await agent.post('/admin/privacy/erase').send({ phone }).expect(200)).body;
    expect(erased.reports).toBe(1);
    const [after] = await db
      .select()
      .from(schema.reports)
      .where(eq(schema.reports.id, res.body.id));
    expect(after).toMatchObject({ reporterPhone: null, reporterName: null, description: null });
    expect(after!.personalDataRemovedAt).not.toBeNull();
    const [entry] = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, 'privacy.data_erased'))
      .orderBy(sql`${schema.auditLog.id} desc`)
      .limit(1);
    expect(entry!.metadata).toMatchObject({ phone: `…${phone.slice(-3)}`, email: null });
    expect(JSON.stringify(entry!.metadata)).not.toContain(phone);
  });

  it('izolare: altă primărie nu vede sesizarea', async () => {
    const north = await loginAs('operator', DEMO.north);
    const res = await post(north.agent, { ...base(DEMO.north), channel: 'counter' }).expect(201);
    const south = await loginAs('admin', DEMO.south);
    await south.agent.get(`/reports/${res.body.id}`).expect(404);
  });

  it('nu se leagă singură de contul de cetățean cu același email (emailul l-a scris funcționarul)', async () => {
    const email = citizenEmail('cont-telefon');
    const { agent } = await loginAs('operator', DEMO.north);
    const res = await post(agent, { ...base(DEMO.north), channel: 'phone', email }).expect(201);
    const [account] = await db
      .insert(schema.citizenAccounts)
      .values({
        email,
        name: 'Cont Test',
        passwordHash: await hashPassword('parola-lunga-de-test-2026'),
        emailVerifiedAt: new Date(),
      })
      .returning({ id: schema.citizenAccounts.id });
    await db.execute(sql`select citizen_link_reports(${account!.id})`);
    const [r] = await db
      .select({ account: schema.reports.citizenAccountId })
      .from(schema.reports)
      .where(eq(schema.reports.id, res.body.id));
    expect(r!.account).toBeNull();
  });
});
