import type { INestApplication } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInvitedUser } from '../src/admin/invitations.js';
import type { AppConfig } from '../src/config.js';
import {
  createUser,
  DEMO,
  loginFully,
  ownerDb,
  sentMail,
  startApp,
  TEST_PASSWORD,
  verifiedEmail,
} from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let db: Db;
let closeDb: () => Promise<void>;

/** „Instituția” internă a platformei, în forma cerută de createUser. */
export const PLATFORM = {
  institutionId: PLATFORM_INSTITUTION_ID,
  slug: 'platforma',
} as unknown as DemoInstitution;

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db, close: closeDb } = ownerDb());
});

afterAll(async () => {
  await app.close();
  await closeDb();
});

const http = () => request(server as never);

describe('contul de super-admin (proprietarul platformei)', () => {
  it('se autentifică cu parolă + 2FA; aparține instituției interne „Platformă”', async () => {
    const owner = await loginFully(
      server,
      await createUser(db, config, { institution: PLATFORM, role: 'super_admin', withTotp: true }),
    );
    const me = (await owner.get('/auth/me').expect(200)).body;
    expect(me).toMatchObject({
      role: 'super_admin',
      institution: { id: PLATFORM_INSTITUTION_ID, slug: 'platforma', name: 'Platformă' },
    });
  });

  it('nu are acces la datele unei primării prin rutele personalului', async () => {
    const owner = await loginFully(
      server,
      await createUser(db, config, { institution: PLATFORM, role: 'super_admin', withTotp: true }),
    );
    for (const path of [
      '/reports',
      '/reports/stats',
      '/admin/users',
      '/admin/dashboard',
      '/admin/branding',
      '/field/tasks',
      '/staff',
    ]) {
      await owner.get(path).expect(403);
    }
  });

  it('„Platformă” nu apare în portalul public', async () => {
    const list = (await http().get('/public/institutions').expect(200)).body;
    expect(list.map((i: { slug: string }) => i.slug)).not.toContain('platforma');
    await http().get('/public/institutions/platforma').expect(404);
  });

  it('un admin de primărie nu poate crea sau face pe cineva super-admin', async () => {
    const admin = await loginFully(
      server,
      await createUser(db, config, { role: 'admin', withTotp: true }),
    );
    await admin
      .post('/admin/users')
      .send({
        name: 'Încercare',
        email: `escaladare-${Date.now()}@example.test`,
        role: 'super_admin',
      })
      .expect(400);
    const victim = await createUser(db, config, { role: 'operator' });
    await admin.patch(`/admin/users/${victim.id}`).send({ role: 'super_admin' }).expect(400);
    const [v] = await db.select().from(schema.users).where(eq(schema.users.id, victim.id));
    expect(v!.role).toBe('operator');
  });

  it('contul creat din terminal primește o invitație, ca orice cont nou', async () => {
    const email = `proprietar-${Date.now()}@example.test`;
    const { db: appDb, close } = (await import('@sesizo/db')).createDb(config.databaseUrl, {
      max: 1,
    });
    try {
      const { token } = await withTenant(appDb, PLATFORM_INSTITUTION_ID, (tx) =>
        createInvitedUser(tx, {
          institutionId: PLATFORM_INSTITUTION_ID,
          role: 'super_admin',
          name: 'Proprietar Test',
          email,
          createdBy: null,
        }),
      );
      const page = (await http().get(`/auth/invitations/${token}`).expect(200)).body;
      expect(page).toMatchObject({ name: 'Proprietar Test', email });
    } finally {
      await close();
    }
  });
});

describe('instituțiile (pentru proprietarul platformei)', () => {
  let owner: Awaited<ReturnType<typeof loginFully>>;
  beforeAll(async () => {
    owner = await loginFully(
      server,
      await createUser(db, config, { institution: PLATFORM, role: 'super_admin', withTotp: true }),
    );
  });

  const newInstitution = (slug: string, adminEmail: string) => ({
    name: `Primăria ${slug}`,
    slug,
    map: { lat: 45.65, lng: 25.6, zoom: 13 },
    admin: { name: 'Ion Admin', email: adminEmail },
  });

  it('instituție nouă: categorii de pornire, primul admin invitat, listată în portal și în listă', async () => {
    const slug = `primaria-${Date.now()}`;
    const email = `admin-${slug}@example.test`;
    const res = await owner
      .post('/platform/institutions')
      .send(newInstitution(slug, email))
      .expect(201);

    const page = (await http().get(`/public/institutions/${slug}`).expect(200)).body;
    expect(page.name).toBe(`Primăria ${slug}`);
    expect(page.categories).toHaveLength(6);
    expect(page.map).toEqual({ lat: 45.65, lng: 25.6, zoom: 13 });

    const mail = sentMail(app).lastTo(email)!;
    expect(mail.subject).toContain('Invitație');
    const token = mail.text.match(/\/invitatie\/([A-Za-z0-9_-]{43})/)![1]!;
    expect((await http().get(`/auth/invitations/${token}`).expect(200)).body).toMatchObject({
      email,
      institution: `Primăria ${slug}`,
    });

    const list = (await owner.get('/platform/institutions').expect(200)).body;
    expect(list.find((i: { id: string }) => i.id === res.body.id)).toMatchObject({
      slug,
      staffCount: 1,
      adminCount: 1,
      reportsThisMonth: 0,
      isListed: true,
    });
    expect(list.map((i: { slug: string }) => i.slug)).not.toContain('platforma');

    // Jurnal: la platformă și la noua instituție.
    const platformLog = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, res.body.id));
    expect(platformLog.map((a) => a.action).sort()).toEqual([
      'institution.created',
      'platform.institution_created',
    ]);
  });

  it('adresă sau email deja folosite → 409 și nu se creează nimic (totul sau nimic)', async () => {
    await owner
      .post('/platform/institutions')
      .send(newInstitution('demo-nord', `x-${Date.now()}@example.test`))
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('slug_taken'));

    const slug = `atomic-${Date.now()}`;
    const res = await owner
      .post('/platform/institutions')
      .send(newInstitution(slug, 'admin@demo-nord.example.test'))
      .expect(409);
    expect(res.body.code).toBe('email_taken');
    await http().get(`/public/institutions/${slug}`).expect(404);
    const [inst] = await db
      .select()
      .from(schema.institutions)
      .where(eq(schema.institutions.slug, slug));
    expect(inst).toBeUndefined();
  });

  it('date invalide → 400 (adresă rezervată sau cu spații, hartă în afara României)', async () => {
    const base = newInstitution('ok-adresa', `y-${Date.now()}@example.test`);
    await owner
      .post('/platform/institutions')
      .send({ ...base, slug: 'platforma' })
      .expect(400);
    await owner
      .post('/platform/institutions')
      .send({ ...base, slug: 'Cu Spatii' })
      .expect(400);
    await owner
      .post('/platform/institutions')
      .send({ ...base, map: { lat: 48.85, lng: 2.35, zoom: 12 } })
      .expect(400);
  });

  it('încă un admin pentru o instituție; nu pentru „Platformă” sau instituții inexistente', async () => {
    const email = `admin2-${Date.now()}@example.test`;
    await owner
      .post(`/platform/institutions/${DEMO.south.institutionId}/admins`)
      .send({ name: 'Al Doilea Admin', email })
      .expect(201);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
    expect(u).toMatchObject({ institutionId: DEMO.south.institutionId, role: 'admin' });
    expect(sentMail(app).lastTo(email)).toBeDefined();

    await owner
      .post(`/platform/institutions/${PLATFORM_INSTITUTION_ID}/admins`)
      .send({ name: 'X Y', email: `z-${Date.now()}@example.test` })
      .expect(404);
    await owner
      .post('/platform/institutions/00000000-0000-4000-8000-0000000fffff/admins')
      .send({ name: 'X Y', email: `w-${Date.now()}@example.test` })
      .expect(404);
  });

  it('adminii și operatorii primăriilor nu au acces la partea platformei', async () => {
    for (const role of ['admin', 'operator'] as const) {
      const agent = await loginFully(
        server,
        await createUser(db, config, { role, withTotp: true }),
      );
      await agent.get('/platform/institutions').expect(403);
      await agent
        .post('/platform/institutions')
        .send(newInstitution(`hack-${Date.now()}`, `h-${Date.now()}@example.test`))
        .expect(403);
    }
    await http().get('/platform/institutions').expect(401);
  });
});

describe('suspendarea unei instituții', () => {
  it('suspendată: dispare din portal, personalul e scos și nu se mai poate autentifica; reactivare', async () => {
    const owner = await loginFully(
      server,
      await createUser(db, config, { institution: PLATFORM, role: 'super_admin', withTotp: true }),
    );
    const slug = `suspendare-${Date.now()}`;
    const adminEmail = `admin-${slug}@example.test`;
    const { id } = (
      await owner
        .post('/platform/institutions')
        .send({
          name: `Primăria ${slug}`,
          slug,
          map: { lat: 45.65, lng: 25.6, zoom: 13 },
          admin: { name: 'Admin Suspendare', email: adminEmail },
        })
        .expect(201)
    ).body as { id: string };
    const inst = { institutionId: id, slug } as unknown as DemoInstitution;

    // O sesizare a unui cetățean, înainte de suspendare.
    const [category] = (await http().get(`/public/institutions/${slug}`).expect(200)).body
      .categories as Array<{ id: string }>;
    const report = await http()
      .post(`/public/institutions/${slug}/reports`)
      .field('categoryId', category!.id)
      .field('lat', '45.65')
      .field('lng', '25.6')
      .field('emailToken', (await verifiedEmail(db, inst)).token)
      .expect(201);

    const staffUser = await createUser(db, config, { institution: inst, withTotp: true });
    const staff = await loginFully(server, staffUser);
    await staff.get('/auth/me').expect(200);
    const invitationToken = sentMail(app)
      .lastTo(adminEmail)!
      .text.match(/\/invitatie\/([A-Za-z0-9_-]{43})/)![1]!;

    await owner.post(`/platform/institutions/${id}/suspend`).expect(200, { status: 'suspended' });

    await staff.get('/auth/me').expect(401); // sesiunea deschisă e închisă
    await http()
      .post('/auth/login')
      .send({ email: staffUser.email, password: TEST_PASSWORD })
      .expect(401);
    await http().get(`/public/institutions/${slug}`).expect(404);
    const list = (await http().get('/public/institutions').expect(200)).body;
    expect(list.map((i: { slug: string }) => i.slug)).not.toContain(slug);
    await http().get(`/auth/invitations/${invitationToken}`).expect(404);
    // Cetățeanul își vede în continuare sesizarea.
    await http().get(`/public/track/${report.body.trackingToken}`).expect(200);

    const row = (await owner.get('/platform/institutions').expect(200)).body.find(
      (i: { id: string }) => i.id === id,
    );
    expect(row.suspendedAt).not.toBeNull();

    await owner.post(`/platform/institutions/${id}/reactivate`).expect(200, { status: 'active' });
    await http().get(`/public/institutions/${slug}`).expect(200);
    // Același cod 2FA nu se poate folosi de două ori: simulăm trecerea timpului.
    await db
      .update(schema.users)
      .set({ totpLastUsedStep: null })
      .where(eq(schema.users.id, staffUser.id));
    await loginFully(server, staffUser).then((a) => a.get('/auth/me').expect(200));

    const actions = (
      await db
        .select({ action: schema.auditLog.action, institutionId: schema.auditLog.institutionId })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.entityId, id))
    ).map((a) => `${a.institutionId === id ? 'instituție' : 'platformă'}:${a.action}`);
    expect(actions).toEqual(
      expect.arrayContaining([
        'instituție:institution.suspended',
        'instituție:institution.reactivated',
        'platformă:platform.institution.suspended',
        'platformă:platform.institution.reactivated',
      ]),
    );
  });

  it('„Platformă” nu se poate suspenda; doar proprietarul poate suspenda', async () => {
    const owner = await loginFully(
      server,
      await createUser(db, config, { institution: PLATFORM, role: 'super_admin', withTotp: true }),
    );
    await owner.post(`/platform/institutions/${PLATFORM_INSTITUTION_ID}/suspend`).expect(404);
    await owner
      .post('/platform/institutions/00000000-0000-4000-8000-0000000fffff/suspend')
      .expect(404);
    const admin = await loginFully(
      server,
      await createUser(db, config, { role: 'admin', withTotp: true }),
    );
    await admin.post(`/platform/institutions/${DEMO.north.institutionId}/suspend`).expect(403);
    await http().get('/public/institutions/demo-nord').expect(200);
  });
});
