import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { todayInRomania } from '../src/public/report-code.js';
import {
  citizenEmail,
  createUser,
  loginFully,
  ownerDb,
  sendConfirmed,
  sentMail,
  startApp,
} from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;
// O primărie doar pentru acest fișier: numerotarea nu e încurcată de alte teste.
let inst: DemoInstitution & { categoryId: string };
let other: DemoInstitution & { categoryId: string };

async function newInstitution(tag: string) {
  const institutionId = randomUUID();
  const slug = `registru-${tag}-${Date.now()}`;
  await db.insert(schema.institutions).values({ id: institutionId, slug, name: `Primăria ${tag}` });
  const [c] = await db
    .insert(schema.categories)
    .values({ institutionId, name: 'Drumuri', slaHours: 240 })
    .returning({ id: schema.categories.id });
  return { institutionId, slug, categoryId: c!.id } as unknown as DemoInstitution & {
    categoryId: string;
  };
}

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  inst = await newInstitution('a');
  other = await newInstitution('b');
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);

async function submit(i: DemoInstitution & { categoryId: string }) {
  const email = citizenEmail();
  const res = await sendConfirmed(
    app,
    http()
      .post(`/public/institutions/${i.slug}/reports`)
      .field('categoryId', i.categoryId)
      .field('lat', '45.75')
      .field('lng', '21.22')
      .expect(201),
    email,
  );
  return { ...(res.body as { code: string; trackingToken: string; registration: string }), email };
}

const [y, m, d] = todayInRomania().split('-');
const today = `${d}.${m}.${y}`;

describe('numărul de înregistrare', () => {
  it('dat la primire, în ordine, cu data zilei; în email, pe pagina de urmărire și în panou', async () => {
    const first = await submit(inst);
    const second = await submit(inst);
    expect(first.registration).toBe(`Nr. 1 / ${today}`);
    expect(second.registration).toBe(`Nr. 2 / ${today}`);
    // Altă primărie are registrul ei.
    expect((await submit(other)).registration).toBe(`Nr. 1 / ${today}`);

    expect(sentMail(app).lastTo(second.email)!.text).toContain(
      `Numărul de înregistrare: Nr. 2 / ${today}.`,
    );
    const view = (await http().get(`/public/track/${second.trackingToken}`).expect(200)).body;
    expect(view.registration).toBe(`Nr. 2 / ${today}`);

    const operator = await loginFully(
      server,
      await createUser(db, config, { institution: inst, withTotp: true }),
    );
    const [r] = await db
      .select({ id: schema.reports.id })
      .from(schema.reports)
      .where(
        and(
          eq(schema.reports.institutionId, inst.institutionId),
          eq(schema.reports.code, second.code),
        ),
      );
    const detail = (await operator.get(`/reports/${r!.id}`).expect(200)).body;
    expect(detail.registration).toBe(`Nr. 2 / ${today}`);
  });

  it('sesizări trimise deodată primesc numere diferite', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => submit(inst)));
    const numbers = results.map((r) => r.registration);
    expect(new Set(numbers).size).toBe(6);
  });

  it('adminul mută registrul înainte (nu înapoi); doar adminul; se notează în jurnal', async () => {
    const admin = await loginFully(
      server,
      await createUser(db, config, { institution: inst, role: 'admin', withTotp: true }),
    );
    const before = (await admin.get('/admin/registry').expect(200)).body;
    expect(before.year).toBe(Number(y));

    const res = await admin.put('/admin/registry').send({ nextNumber: 4521 }).expect(200);
    expect(res.body.nextNumber).toBe(4521);
    expect((await submit(inst)).registration).toBe(`Nr. 4521 / ${today}`);

    const back = await admin.put('/admin/registry').send({ nextNumber: 100 }).expect(409);
    expect(back.body).toMatchObject({ code: 'registry_backwards', nextNumber: 4522 });

    const operator = await loginFully(
      server,
      await createUser(db, config, { institution: inst, withTotp: true }),
    );
    await operator.get('/admin/registry').expect(403);
    await operator.put('/admin/registry').send({ nextNumber: 9000 }).expect(403);

    const audit = await db
      .select({ metadata: schema.auditLog.metadata })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, 'registry.next_number_set'));
    expect(audit.map((a) => a.metadata)).toContainEqual(expect.objectContaining({ to: 4521 }));
  });
});
