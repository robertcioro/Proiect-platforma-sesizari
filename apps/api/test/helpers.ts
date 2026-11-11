import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { createDb, hashPassword, schema, type Db } from '@sesizo/db';
import { DEMO, testDatabaseUrls, type DemoInstitution } from '@sesizo/db/testing';
import type { StaffRole } from '@sesizo/shared';
import { Secret, TOTP } from 'otpauth';
import { solveChallenge } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { encryptSecret } from '../src/auth/crypto.js';
import type { MemoryMailer } from '../src/mail/mailer.js';
import { MAILER } from '../src/tokens.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { TEST_PASSWORD } from './constants.js';

export { DEMO, TEST_PASSWORD };

export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL_APP: testDatabaseUrls().app,
    LOGIN_RATE_LIMIT_PER_MINUTE: '1000',
    REPORT_RATE_LIMIT_PER_HOUR: '1000',
    VERIFY_RATE_LIMIT_PER_HOUR: '1000',
    REPORTS_PER_EMAIL_PER_DAY: '1000',
    MESSAGES_PER_INSTITUTION_PER_HOUR: '100000',
    EMAIL_VERIFICATIONS_PER_DAY: '1000',
    MAIL_MODE: 'memory',
    PUBLIC_BASE_URL: 'http://portal.test',
    // Anti-spam foarte ușor în teste (rezolvat instant).
    ALTCHA_COST: '1',
    ALTCHA_MAX_COUNTER: '20',
    // Fiecare rulare de test are propriul folder temporar pentru poze.
    STORAGE_DIR: mkdtempSync(join(tmpdir(), 'sesizo-test-uploads-')),
    ...overrides,
  });
}

export async function startApp(overrides: Record<string, string> = {}) {
  const config = testConfig(overrides);
  const app: INestApplication = await createApp(config);
  // Serverul ascultă o singură dată (port liber ales automat), pentru toate cererile din test.
  await app.listen(0, '127.0.0.1');
  return { app, config, server: app.getHttpServer() };
}

/** Conexiune de proprietar, doar pentru pregătirea și verificarea datelor în teste. */
export function ownerDb(): { db: Db; close: () => Promise<void> } {
  return createDb(testDatabaseUrls().owner, { max: 2 });
}

export interface TestUser {
  id: string;
  email: string;
  totpSecret: string | null;
}

/** Creează un utilizator nou (email unic), opțional cu 2FA deja activat. */
export async function createUser(
  db: Db,
  config: AppConfig,
  opts: {
    institution?: DemoInstitution;
    role?: StaffRole;
    withTotp?: boolean;
    isActive?: boolean;
    departmentId?: string;
  } = {},
): Promise<TestUser> {
  const institution = opts.institution ?? DEMO.north;
  const totpSecret = opts.withTotp ? new Secret({ size: 20 }).base32 : null;
  const email = `test-${randomUUID()}@${institution.slug}.example.test`;
  const [row] = await db
    .insert(schema.users)
    .values({
      institutionId: institution.institutionId,
      role: opts.role ?? 'operator',
      name: 'Utilizator Test',
      email,
      isActive: opts.isActive ?? true,
      departmentId: opts.departmentId ?? null,
      passwordHash: await hashPassword(TEST_PASSWORD),
      totpSecretEnc: totpSecret ? encryptSecret(totpSecret, config.totpEncryptionKey) : null,
      totpEnabledAt: totpSecret ? new Date() : null,
    })
    .returning({ id: schema.users.id });
  return { id: row!.id, email, totpSecret };
}

export function totpCode(secret: string, offsetSeconds = 0): string {
  return new TOTP({ secret: Secret.fromBase32(secret), digits: 6, period: 30 }).generate({
    timestamp: Date.now() + offsetSeconds * 1000,
  });
}

/** Login complet (parolă + 2FA). Întoarce un „browser” (agent) care păstrează cookie-ul. */
export async function loginFully(server: unknown, user: TestUser) {
  const agent = request.agent(server as never);
  await agent
    .post('/auth/login')
    .send({ email: user.email, password: TEST_PASSWORD })
    .expect(200, { state: 'mfa_required' });
  await agent
    .post('/auth/2fa/verify')
    .send({ code: totpCode(user.totpSecret!) })
    .expect(200, { state: 'active' });
  return agent;
}

export function sessionCookie(res: request.Response): string | undefined {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return raw?.find((c) => c.startsWith('sid='));
}

/** Emailurile „trimise” în teste (MAIL_MODE=memory). */
export function sentMail(app: INestApplication): MemoryMailer {
  return app.get<MemoryMailer>(MAILER);
}

/** O adresă de email nouă de cetățean (fictivă, unică). */
export function citizenEmail(tag = 'cetatean'): string {
  return `${tag}-${randomUUID()}@example.test`.toLowerCase();
}

/**
 * Apasă linkul „Confirmă” din ultimul email primit de adresă (ca cetățeanul, în portal):
 * sesizarea primește număr de înregistrare și termen, iar susținerea se numără.
 */
export async function confirmFromMail(
  app: INestApplication,
  email: string,
): Promise<request.Response> {
  const mail = sentMail(app).lastTo(email.toLowerCase());
  const m = mail?.text.match(/\/([a-z0-9-]+)\/confirmare\/([A-Za-z0-9_-]+)/);
  if (!m) throw new Error(`Nu există un link de confirmare pentru ${email}`);
  return request(app.getHttpServer() as never)
    .post(`/public/institutions/${m[1]}/confirmations/${m[2]}`)
    .expect(200);
}

/** Rezolvă provocarea anti-spam, ca un browser. */
export async function altchaPayload(server: unknown): Promise<string> {
  const challenge = (
    await request(server as never)
      .get('/public/challenge')
      .expect(200)
  ).body;
  const solution = await solveChallenge({ challenge, deriveKey });
  return Buffer.from(JSON.stringify({ challenge, solution })).toString('base64');
}

/**
 * Trimite cererea ca cetățeanul din portal (email + anti-spam), apoi apasă „Confirmă” din email.
 * Întoarce răspunsul trimiterii, cu numărul de înregistrare primit la confirmare.
 */
export async function sendConfirmed(
  app: INestApplication,
  req: request.Test,
  email: string = citizenEmail(),
): Promise<request.Response> {
  const res = await req
    .field('email', email)
    .field('altcha', await altchaPayload(app.getHttpServer()));
  if (res.status === 200 || res.status === 201) {
    const confirmed = await confirmFromMail(app, email);
    res.body = { ...res.body, registration: confirmed.body.registration, confirmed: true };
  }
  return res;
}

/** La fel, pentru „Mă afectează și pe mine” (cerere JSON, nu formular). */
export async function supportConfirmed(
  app: INestApplication,
  req: request.Test,
  email: string = citizenEmail(),
): Promise<request.Response> {
  const res = await req.send({ email, altcha: await altchaPayload(app.getHttpServer()) });
  if ((res.status === 200 || res.status === 201) && res.body.pending) {
    // Ca înainte de confirmare nu există link de urmărire: îl dă confirmarea.
    const c = await confirmFromMail(app, email);
    res.body = {
      code: c.body.code,
      trackingToken: c.body.trackingToken,
      alreadySupported: c.body.alreadyConfirmed,
    };
  }
  return res;
}
