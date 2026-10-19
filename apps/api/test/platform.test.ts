import type { INestApplication } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInvitedUser } from '../src/admin/invitations.js';
import type { AppConfig } from '../src/config.js';
import { createUser, loginFully, ownerDb, startApp } from './helpers.js';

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
