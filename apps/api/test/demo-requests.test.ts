import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DemoInstitution } from '@sesizo/db/testing';
import type { AppConfig } from '../src/config.js';
import { DEMO_REQUESTS_DAYS, PrivacyService } from '../src/privacy/privacy.service.js';
import {
  altchaPayload,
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

const http = () => request(server as never);

const PLATFORM = {
  institutionId: PLATFORM_INSTITUTION_ID,
  slug: 'platforma',
} as unknown as DemoInstitution;

/** O cerere completă și validă, cu o organizație unică (ca s-o găsim apoi în listă). */
async function validBody(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Ana Popescu',
    organization: `Primăria Test ${randomUUID().slice(0, 8)}`,
    orgType: 'association',
    email: 'ana@example.test',
    phone: '+40 712 345 678',
    message: 'Am dori o prezentare.\nMulțumim!',
    consent: true,
    altcha: await altchaPayload(server),
    ...overrides,
  };
}

async function rowsFor(organization: string) {
  return db
    .select()
    .from(schema.demoRequests)
    .where(eq(schema.demoRequests.organization, organization));
}

describe('formularul „Cere o demonstrație” (site-ul de prezentare)', () => {
  it('salvează cererea în „Platformă” și trimite email proprietarilor platformei', async () => {
    const owner = await createUser(db, config, {
      institution: PLATFORM,
      role: 'super_admin',
      withTotp: true,
    });
    const body = await validBody();
    await http().post('/public/demo-requests').send(body).expect(202);

    const [row] = await rowsFor(body.organization);
    expect(row).toMatchObject({
      institutionId: PLATFORM_INSTITUTION_ID,
      name: 'Ana Popescu',
      email: 'ana@example.test',
      phone: '+40 712 345 678',
      orgType: 'association',
      handledAt: null,
    });
    expect(row!.consentAt).toBeInstanceOf(Date);

    const mail = sentMail(app).lastTo(owner.email);
    expect(mail?.subject).toBe(`Cerere de demonstrație: ${body.organization}`);
    expect(mail?.text).toContain('ana@example.test');
    expect(mail?.text).toContain('Tip: Asociație de proprietari / administrare');
    expect(mail?.text).toContain('/platforma/cereri');
  });

  it('fără bifa de confidențialitate, fără anti-spam sau cu câmpul-capcană: refuzată', async () => {
    for (const overrides of [
      { consent: false },
      { consent: undefined },
      { altcha: 'nu-e-valid' },
      { website: 'https://spam.example' },
    ]) {
      const body = await validBody(overrides);
      await http().post('/public/demo-requests').send(body).expect(400);
      expect(await rowsFor(body.organization)).toHaveLength(0);
    }
  });

  it('refuză câmpuri invalide: email greșit, telefon ciudat, salt de rând în subiect, texte prea lungi', async () => {
    for (const overrides of [
      { email: 'nu-e-email' },
      { orgType: 'guvern' },
      { orgType: undefined },
      { phone: 'sună-mă' },
      { organization: 'Primăria\r\nBcc: victima@example.test' },
      { name: 'A' },
      { message: 'x'.repeat(2001) },
    ]) {
      await http()
        .post('/public/demo-requests')
        .send(await validBody(overrides))
        .expect(400);
    }
  });

  it('telefonul și mesajul sunt opționale', async () => {
    const body = await validBody({ phone: '', message: '' });
    await http().post('/public/demo-requests').send(body).expect(202);
    const [row] = await rowsFor(body.organization);
    expect(row).toMatchObject({ phone: null, message: null });
  });

  it('are limită de trimiteri pe oră pentru aceeași adresă IP', async () => {
    const limited = await startApp({ VERIFY_RATE_LIMIT_PER_HOUR: '2' });
    try {
      const send = async () =>
        request(limited.server as never)
          .post('/public/demo-requests')
          .send(await validBody({ altcha: await altchaPayload(limited.server) }));
      expect((await send()).status).toBe(202);
      expect((await send()).status).toBe(202);
      expect((await send()).status).toBe(429);
    } finally {
      await limited.app.close();
    }
  });
});

describe('cererile de demonstrație în panou', () => {
  it('le vede doar proprietarul platformei; le poate marca „rezolvate” (cu jurnal)', async () => {
    const body = await validBody();
    await http().post('/public/demo-requests').send(body).expect(202);

    const owner = await createUser(db, config, {
      institution: PLATFORM,
      role: 'super_admin',
      withTotp: true,
    });
    const agent = await loginFully(server, owner);
    const list = (await agent.get('/platform/demo-requests').expect(200)).body as Array<{
      id: string;
      organization: string;
      handledAt: string | null;
    }>;
    const item = list.find((r) => r.organization === body.organization);
    expect(item).toMatchObject({ handledAt: null });

    await agent.post(`/platform/demo-requests/${item!.id}/handled`).expect(204);
    // A doua oară: deja rezolvată.
    await agent.post(`/platform/demo-requests/${item!.id}/handled`).expect(404);

    const [row] = await rowsFor(body.organization);
    expect(row).toMatchObject({ handledBy: owner.id });
    expect(row!.handledAt).toBeInstanceOf(Date);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, item!.id));
    expect(audit.map((a) => a.action)).toEqual(['platform.demo_request_handled']);
  });

  it('personalul unei primării (chiar admin) și vizitatorii fără cont nu le văd', async () => {
    const admin = await loginFully(
      server,
      await createUser(db, config, { institution: DEMO.north, role: 'admin', withTotp: true }),
    );
    await admin.get('/platform/demo-requests').expect(403);
    await http().get('/platform/demo-requests').expect(401);
  });

  it('o primărie nu poate citi rândurile, nici cu contextul ei de tenant (RLS)', async () => {
    const body = await validBody();
    await http().post('/public/demo-requests').send(body).expect(202);
    const { createDb } = await import('@sesizo/db');
    const { testDatabaseUrls } = await import('@sesizo/db/testing');
    const appDb = createDb(testDatabaseUrls().app, { max: 1 });
    try {
      const seen = await withTenant(appDb.db, DEMO.north.institutionId, (tx) =>
        tx.select().from(schema.demoRequests),
      );
      expect(seen).toHaveLength(0);
      // Nici nu poate scrie o cerere „a platformei” din contextul ei.
      await expect(
        withTenant(appDb.db, DEMO.north.institutionId, (tx) =>
          tx.insert(schema.demoRequests).values({
            institutionId: PLATFORM_INSTITUTION_ID,
            name: 'X',
            organization: 'Y',
            email: 'x@example.test',
            consentAt: new Date(),
          }),
        ),
      ).rejects.toThrow();
    } finally {
      await appDb.close();
    }
  });
});

describe('păstrarea datelor', () => {
  it(`cererile mai vechi de ${DEMO_REQUESTS_DAYS} de zile se șterg automat`, async () => {
    const old = await validBody();
    const fresh = await validBody();
    await http().post('/public/demo-requests').send(old).expect(202);
    await http().post('/public/demo-requests').send(fresh).expect(202);
    await db
      .update(schema.demoRequests)
      .set({ createdAt: new Date(Date.now() - (DEMO_REQUESTS_DAYS + 1) * 86_400_000) })
      .where(eq(schema.demoRequests.organization, old.organization));

    await app.get(PrivacyService).cleanup(PLATFORM_INSTITUTION_ID);

    expect(await rowsFor(old.organization)).toHaveLength(0);
    expect(await rowsFor(fresh.organization)).toHaveLength(1);
  });
});
