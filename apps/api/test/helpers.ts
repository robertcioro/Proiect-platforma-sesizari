import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { createDb, hashPassword, schema, type Db } from '@sesizo/db';
import { DEMO, testDatabaseUrls, type DemoInstitution } from '@sesizo/db/testing';
import type { StaffRole } from '@sesizo/shared';
import { Secret, TOTP } from 'otpauth';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { encryptSecret } from '../src/auth/crypto.js';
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
    // Fiecare rulare de test are propriul folder temporar pentru poze.
    STORAGE_DIR: mkdtempSync(join(tmpdir(), 'sesizo-test-uploads-')),
    ...overrides,
  });
}

export async function startApp(overrides: Record<string, string> = {}) {
  const config = testConfig(overrides);
  const app: INestApplication = await createApp(config);
  await app.init();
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
