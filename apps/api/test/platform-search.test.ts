import type { INestApplication } from '@nestjs/common';
import { type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import {
  createUser,
  DEMO,
  loginFully,
  ownerDb,
  sentMail,
  startApp,
  verifiedEmail,
} from './helpers.js';
import { schema } from '@sesizo/db';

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

describe('căutarea rapidă a platformei', () => {
  it('doar proprietarul platformei; cel puțin 2 caractere', async () => {
    const admin = await loginFully(
      server,
      await createUser(db, config, { institution: DEMO.north, role: 'admin', withTotp: true }),
    );
    await admin.get('/platform/search?q=demo').expect(403);
    await platform.get('/platform/search?q=d').expect(400);
  });

  it('găsește instituții, oameni (nume sau email) și sesizări (număr), fără date ale cetățenilor', async () => {
    const insts = (await platform.get('/platform/search?q=Demo Nord').expect(200)).body;
    expect(insts.institutions).toContainEqual(
      expect.objectContaining({ id: DEMO.north.institutionId, state: 'active' }),
    );

    const [pending] = await db
      .insert(schema.users)
      .values({
        institutionId: DEMO.south.institutionId,
        role: 'operator',
        name: 'Viorica Căutată',
        email: `cautata-${Date.now()}@demo-sud.example.test`,
      })
      .returning({ id: schema.users.id, email: schema.users.email });
    const people = (await platform.get('/platform/search?q=viorica căut').expect(200)).body.people;
    expect(people).toContainEqual(
      expect.objectContaining({
        id: pending!.id,
        institutionId: DEMO.south.institutionId,
        institution: 'Primăria Demo Sud',
        role: 'operator',
        pending: true,
      }),
    );

    const { token } = await verifiedEmail(db, DEMO.north);
    const res = await request(server as never)
      .post(`/public/institutions/${DEMO.north.slug}/reports`)
      .field('categoryId', DEMO.north.categoryId)
      .field('lat', '45.75')
      .field('lng', '21.22')
      .field('description', 'Text al cetățeanului, nu apare în căutare')
      .field('emailToken', token)
      .expect(201);
    const found = (
      await platform.get(`/platform/search?q=${res.body.code.toLowerCase()}`).expect(200)
    ).body.reports;
    const r = found.find(
      (x: { code: string; institutionId: string }) =>
        x.code === res.body.code && x.institutionId === DEMO.north.institutionId,
    );
    expect(Object.keys(r).sort()).toEqual([
      'category',
      'code',
      'institution',
      'institutionId',
      'status',
    ]);

    // Retrimite invitația din căutare.
    await platform
      .post(
        `/platform/institutions/${DEMO.south.institutionId}/users/${pending!.id}/resend-invitation`,
      )
      .expect(200);
    expect(sentMail(app).lastTo(pending!.email)!.text).toContain('/invitatie/');
  });
});
