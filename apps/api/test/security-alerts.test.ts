import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { deviceLabel } from '../src/auth/security-alerts.service.js';
import type { AppConfig } from '../src/config.js';
import {
  createUser,
  DEMO,
  loginFully,
  ownerDb,
  sentMail,
  startApp,
  TEST_PASSWORD,
  totpCode,
  type TestUser,
} from './helpers.js';

const PLATFORM = {
  institutionId: PLATFORM_INSTITUTION_ID,
  slug: 'platforma',
} as unknown as DemoInstitution;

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

const mailsTo = (email: string) => sentMail(app).sent.filter((m) => m.to === email);

/** Intrare completă dintr-un „browser” dat (păstrează cookie-urile, deci și dispozitivul). */
async function loginWith(agent: ReturnType<typeof request.agent>, user: TestUser, offset = 0) {
  await agent.post('/auth/login').send({ email: user.email, password: TEST_PASSWORD }).expect(200);
  await agent
    .post('/auth/2fa/verify')
    .set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36')
    .send({ code: totpCode(user.totpSecret!, offset) })
    .expect(200);
}

describe('alertă la intrarea de pe un dispozitiv nou', () => {
  it('prima intrare nu trimite alertă; un browser nou da; același browser, din nou, nu', async () => {
    const user = await createUser(db, config, { role: 'operator', withTotp: true });
    const laptop = request.agent(server as never);
    await loginWith(laptop, user);
    expect(mailsTo(user.email)).toEqual([]);

    const phone = request.agent(server as never);
    await loginWith(phone, user, 30);
    const alerts = mailsTo(user.email);
    expect(alerts.map((m) => m.subject)).toEqual(['Intrare nouă în contul tău']);
    expect(alerts[0]!.text).toContain('Chrome pe Windows');

    await phone.post('/auth/logout').expect(204);
    // Codul următor ar fi peste 60 de secunde: „uităm” doar codul folosit, ca să putem intra iar.
    await db
      .update(schema.users)
      .set({ totpLastUsedStep: null })
      .where(eq(schema.users.id, user.id));
    await loginWith(phone, user);
    expect(mailsTo(user.email)).toHaveLength(1);

    const devices = await db
      .select({ label: schema.knownDevices.label })
      .from(schema.knownDevices)
      .where(eq(schema.knownDevices.userId, user.id));
    expect(devices).toHaveLength(2);
  });

  it('proprietarul platformei: email la FIECARE intrare, către toți proprietarii', async () => {
    const owner = await createUser(db, config, {
      institution: PLATFORM,
      role: 'super_admin',
      withTotp: true,
    });
    const colleague = await createUser(db, config, {
      institution: PLATFORM,
      role: 'super_admin',
      withTotp: true,
    });
    const about = (to: string) =>
      mailsTo(to).filter((m) => m.text.includes(owner.email) && m.subject.includes('proprietar'));

    // Prima intrare, apoi din nou de pe același laptop: câte un email de fiecare dată.
    const laptop = request.agent(server as never);
    await loginWith(laptop, owner);
    await laptop.post('/auth/logout').expect(204);
    await db
      .update(schema.users)
      .set({ totpLastUsedStep: null })
      .where(eq(schema.users.id, owner.id));
    await loginWith(laptop, owner);
    // Apoi de pe un dispozitiv nou: subiectul spune clar „nouă”.
    await loginWith(request.agent(server as never), owner, 30);

    for (const to of [owner.email, colleague.email]) {
      const mails = about(to);
      expect(mails.map((m) => m.subject)).toEqual([
        'Intrare în contul de proprietar al platformei',
        'Intrare în contul de proprietar al platformei',
        'Intrare nouă într-un cont de proprietar al platformei',
      ]);
      expect(mails[1]!.text).toContain('un dispozitiv cunoscut');
      expect(mails[2]!.text).toContain('dispozitiv NOU');
      expect(mails[2]!.text).toContain('Chrome pe Windows');
    }
  });

  it('un cookie de dispozitiv inventat nu e „recunoscut” (în bază stă doar amprenta)', async () => {
    const user = await createUser(db, config, { role: 'operator', withTotp: true });
    await loginWith(request.agent(server as never), user);
    const other = request.agent(server as never);
    other.jar.setCookie(`did=${randomBytes(32).toString('base64url')}`);
    await loginWith(other, user, 30);
    expect(mailsTo(user.email)).toHaveLength(1);
  });

  it('numele dispozitivului, pe înțelesul oamenilor', () => {
    expect(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Version/18.0 Safari/604.1')).toBe(
      'Safari pe iPhone',
    );
    expect(deviceLabel('Mozilla/5.0 (Macintosh) Chrome/140.0 Safari/537.36 Edg/140.0')).toBe(
      'Edge pe macOS',
    );
    expect(deviceLabel(undefined)).toBe('un browser necunoscut');
  });
});

describe('alte alerte de securitate', () => {
  it('contul blocat după prea multe încercări: persoana află pe email', async () => {
    const user = await createUser(db, config, { role: 'operator', withTotp: true });
    for (let i = 0; i < config.maxFailedLogins; i++) {
      await request(server as never)
        .post('/auth/login')
        .send({ email: user.email, password: 'gresit-gresit-gresit' })
        .expect(401);
    }
    await vi.waitFor(() =>
      expect(mailsTo(user.email).map((m) => m.subject)).toEqual([
        'Contul tău a fost blocat temporar',
      ]),
    );
  });

  it('cheie de securitate ștearsă: email către persoană', async () => {
    const user = await createUser(db, config, { role: 'operator', withTotp: true });
    const [key] = await db
      .insert(schema.userPasskeys)
      .values({
        institutionId: DEMO.north.institutionId,
        userId: user.id,
        credentialId: randomBytes(16).toString('base64url'),
        publicKey: 'x',
        name: 'Telefonul meu',
      })
      .returning({ id: schema.userPasskeys.id });
    const agent = await loginFully(server, user);
    await agent.delete(`/auth/passkeys/${key!.id}`).expect(204);
    const mail = mailsTo(user.email).at(-1)!;
    expect(mail.subject).toBe('Cheie de securitate ștearsă');
    expect(mail.text).toContain('„Telefonul meu”');
  });

  it('modul suport: adminii instituției primesc emailul, cu motivul', async () => {
    const admin = await createUser(db, config, {
      institution: DEMO.south,
      role: 'admin',
      withTotp: true,
    });
    const operator = await createUser(db, config, { institution: DEMO.south, withTotp: true });
    const owner = await loginFully(
      server,
      await createUser(db, config, { institution: PLATFORM, role: 'super_admin', withTotp: true }),
    );
    await owner
      .post(`/platform/institutions/${DEMO.south.institutionId}/support`)
      .send({ reason: 'Ajutor la configurarea categoriilor' })
      .expect(200);
    const mail = mailsTo(admin.email).at(-1)!;
    expect(mail.subject).toBe('Echipa platformei a intrat în panoul instituției (mod suport)');
    expect(mail.text).toContain('Ajutor la configurarea categoriilor');
    expect(mailsTo(operator.email)).toEqual([]);
  });

  it('acțiunile importante ale platformei ajung la toți proprietarii', async () => {
    const actor = await createUser(db, config, {
      institution: PLATFORM,
      role: 'super_admin',
      withTotp: true,
    });
    const colleague = await createUser(db, config, {
      institution: PLATFORM,
      role: 'super_admin',
      withTotp: true,
    });
    const owner = await loginFully(server, actor);
    // O primărie doar pentru acest test (celelalte teste folosesc primăriile demo în paralel).
    const slug = `alerta-${Date.now()}`;
    const { id } = (
      await owner
        .post('/platform/institutions')
        .send({
          name: `Primăria ${slug}`,
          slug,
          map: { lat: 45.65, lng: 25.6, zoom: 13 },
          admin: { name: 'Ion Admin', email: `admin-${slug}@example.test` },
        })
        .expect(201)
    ).body as { id: string };
    await owner.post(`/platform/institutions/${id}/suspend`).expect(200);
    await owner.post(`/platform/institutions/${id}/reactivate`).expect(200);
    for (const who of [actor, colleague]) {
      // (Intrările proprietarilor au emailurile lor, verificate separat.)
      const platform = mailsTo(who.email).filter((m) => m.subject.startsWith('Platformă:'));
      expect(platform.map((m) => m.subject)).toEqual([
        `Platformă: instituție nouă – Primăria ${slug}`,
        `Platformă: instituție suspendată – Primăria ${slug}`,
        `Platformă: instituție reactivată – Primăria ${slug}`,
      ]);
    }
  });
});
