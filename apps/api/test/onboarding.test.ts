import type { INestApplication } from '@nestjs/common';
import { schema, STRUCTURE_BY_TYPE, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { createUser, DEMO, loginFully, ownerDb, sentMail, startApp } from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;
let platform: request.Agent;
const PLATFORM = {
  institutionId: PLATFORM_INSTITUTION_ID,
  slug: 'platforma',
} as unknown as DemoInstitution;
const MAP = { lat: 45.75, lng: 21.22, zoom: 13 };

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
  platform = await loginFully(
    server,
    await createUser(db, config, { institution: PLATFORM, role: 'super_admin', withTotp: true }),
  );
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);
const uniq = () => `${Date.now()}-${Math.floor(Math.random() * 1000)}`;

async function draft() {
  const slug = `asistent-${uniq()}`;
  const res = await platform
    .post('/platform/onboarding')
    .send({ name: 'Primăria Asistent', slug, map: MAP })
    .expect(201);
  return { id: res.body.id as string, slug };
}

describe('„Implementează primărie nouă”', () => {
  it('doar proprietarul platformei; instituția nouă e „în pregătire”, invizibilă public', async () => {
    const admin = await loginFully(
      server,
      await createUser(db, config, { institution: DEMO.north, role: 'admin', withTotp: true }),
    );
    await admin
      .post('/platform/onboarding')
      .send({ name: 'X', slug: `x-${uniq()}`, map: MAP })
      .expect(403);

    const { id, slug } = await draft();
    await http().get(`/public/institutions/${slug}`).expect(404);
    const listed = (await http().get('/public/institutions').expect(200)).body;
    expect(listed.map((i: { slug: string }) => i.slug)).not.toContain(slug);
    const list = (await platform.get('/platform/institutions').expect(200)).body;
    expect(list.find((i: { id: string }) => i.id === id)).toMatchObject({
      launchedAt: null,
      onboardingStep: 2,
    });
    await platform.get(`/platform/onboarding/${PLATFORM_INSTITUTION_ID}`).expect(404);
  });

  it('parcurgere completă: date de bază, structură, registru, date personale, echipă, lansare', async () => {
    const { id, slug } = await draft();
    const base = `/platform/onboarding/${id}`;

    // 1. Datele de bază: culoare cu contrast prea mic refuzată.
    await platform
      .put(`${base}/basics`)
      .send({ name: 'Primăria Asistent', map: MAP, actionColor: '#ffff00' })
      .expect(400);
    let s = (
      await platform
        .put(`${base}/basics`)
        .send({ name: 'Primăria Nouă', map: MAP, actionColor: '#0b6b4f' })
        .expect(200)
    ).body;
    expect(s).toMatchObject({ name: 'Primăria Nouă', actionColor: '#0b6b4f' });
    const png = await sharp({
      create: { width: 120, height: 140, channels: 4, background: '#0b6b4f' },
    })
      .png()
      .toBuffer();
    s = (await platform.put(`${base}/logo`).attach('logo', png, 'stema.png').expect(200)).body;
    expect(s.logoVersion).toBe(1);
    await platform.get(`${base}/logo`).expect(200);

    // 2. Structura după tip: categorii legate de departamente.
    const templates = (await platform.get('/platform/onboarding/templates').expect(200)).body;
    expect(templates.municipiu).toEqual(STRUCTURE_BY_TYPE.municipiu);
    s = (
      await platform
        .put(`${base}/structure`)
        .send({ type: 'comuna', items: STRUCTURE_BY_TYPE.comuna })
        .expect(200)
    ).body;
    expect(s.type).toBe('comuna');
    expect(s.categories).toHaveLength(STRUCTURE_BY_TYPE.comuna.length);
    expect(s.categories[0]).toMatchObject({
      category: 'Drumuri',
      department: 'Compartimentul Tehnic',
    });
    expect(s.departments).toEqual(['Compartimentul Tehnic', 'Secretariat']);

    // 4–5. Registrul și datele personale.
    s = (await platform.put(`${base}/registry`).send({ nextNumber: 120 }).expect(200)).body;
    expect(s.nextRegistrationNumber).toBe(120);
    s = (
      await platform
        .put(`${base}/privacy`)
        .send({
          dpoName: 'Compartiment juridic',
          dpoEmail: 'dpo@nou.example.test',
          retentionMonths: 12,
        })
        .expect(200)
    ).body;
    expect(s.privacy).toMatchObject({ retentionMonths: 12, dpoName: 'Compartiment juridic' });

    // 6. Echipa: fără admin, lansarea e refuzată.
    const adminEmail = `admin-${uniq()}@nou.example.test`;
    const workerEmail = `teren-${uniq()}@nou.example.test`;
    s = (
      await platform
        .post(`${base}/people`)
        .send({
          name: 'Ion Teren',
          email: workerEmail,
          role: 'field_worker',
          department: 'Compartimentul Tehnic',
        })
        .expect(201)
    ).body;
    expect(s.people[0]).toMatchObject({ department: 'Compartimentul Tehnic', active: false });
    await platform
      .post(`${base}/people`)
      .send({ name: 'Altcineva', email: workerEmail, role: 'operator' })
      .expect(409);
    const nr = (await platform.post(`${base}/launch`).expect(400)).body;
    expect(nr).toMatchObject({ code: 'not_ready', missing: ['admin'] });

    await platform
      .post(`${base}/people`)
      .send({ name: 'Ana Admin', email: adminEmail, role: 'admin' })
      .expect(201);
    const extra = (
      await platform
        .post(`${base}/people`)
        .send({ name: 'De Șters', email: `sterge-${uniq()}@nou.example.test`, role: 'operator' })
        .expect(201)
    ).body.people.find((p: { name: string }) => p.name === 'De Șters');
    s = (await platform.delete(`${base}/people/${extra.id}`).expect(200)).body;
    expect(s.people).toHaveLength(2);

    // Nicio invitație înainte de lansare.
    expect(sentMail(app).lastTo(adminEmail)).toBeUndefined();
    await platform.put(`${base}/step`).send({ step: 7 }).expect(200);

    // 7. Lansarea: publică, invitații trimise; apoi asistentul nu mai schimbă structura.
    const launched = (await platform.post(`${base}/launch`).expect(200)).body;
    expect(launched).toEqual({ status: 'launched', invitations: 2 });
    await http().get(`/public/institutions/${slug}`).expect(200);
    expect(sentMail(app).lastTo(adminEmail)!.text).toContain('/invitatie/');
    expect(sentMail(app).lastTo(workerEmail)!.text).toContain('/invitatie/');
    await platform.post(`${base}/launch`).expect(409);
    await platform
      .put(`${base}/structure`)
      .send({ type: 'oras', items: STRUCTURE_BY_TYPE.oras })
      .expect(409);

    const [inst] = await db
      .select({
        isListed: schema.institutions.isListed,
        launchedAt: schema.institutions.launchedAt,
      })
      .from(schema.institutions)
      .where(eq(schema.institutions.id, id));
    expect(inst!.isListed).toBe(true);
    expect(inst!.launchedAt).not.toBeNull();
    const audit = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.institutionId, id),
          eq(schema.auditLog.action, 'institution.launched'),
        ),
      );
    expect(audit).toHaveLength(1);
  });
});
