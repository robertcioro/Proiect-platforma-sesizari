import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config.js';
import { DB } from '../src/tokens.js';
import { createUser, loginFully, ownerDb, startApp, type TestUser } from './helpers.js';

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

async function activeSession(user: TestUser) {
  const [s] = await db
    .select({ expiresAt: schema.sessions.expiresAt })
    .from(schema.sessions)
    .where(eq(schema.sessions.userId, user.id))
    .orderBy(sql`${schema.sessions.createdAt} desc`)
    .limit(1);
  return s!;
}

const hoursLeft = (d: Date) => (d.getTime() - Date.now()) / 3_600_000;

async function idleFor(user: TestUser, minutes: number) {
  await db
    .update(schema.sessions)
    .set({ lastSeenAt: sql`now() - make_interval(mins => ${minutes})` })
    .where(eq(schema.sessions.userId, user.id));
}

describe('limite de sesiune', () => {
  it('proprietarul platformei: sesiune de 8 ore (personalul: 12)', async () => {
    const owner = await createUser(db, config, {
      institution: PLATFORM,
      role: 'super_admin',
      withTotp: true,
    });
    const operator = await createUser(db, config, { role: 'operator', withTotp: true });
    await loginFully(server, owner);
    await loginFully(server, operator);
    expect(hoursLeft((await activeSession(owner)).expiresAt)).toBeCloseTo(8, 1);
    expect(hoursLeft((await activeSession(operator)).expiresAt)).toBeCloseTo(12, 1);
  });

  it('proprietarul platformei e scos după 60 de minute fără activitate (personalul: după 120)', async () => {
    const owner = await createUser(db, config, {
      institution: PLATFORM,
      role: 'super_admin',
      withTotp: true,
    });
    const operator = await createUser(db, config, { role: 'operator', withTotp: true });
    const o = await loginFully(server, owner);
    const p = await loginFully(server, operator);
    await idleFor(owner, 61);
    await idleFor(operator, 61);
    await o.get('/auth/me').expect(401);
    await p.get('/auth/me').expect(200);
  });
});

describe('limite în baza de date', () => {
  it('conexiunile aplicației opresc interogările lungi și tranzacțiile uitate deschise', async () => {
    const appDb = app.get<Db>(DB);
    const [st] = await appDb.execute<{ statement_timeout: string }>(sql`show statement_timeout`);
    const [it] = await appDb.execute<{ idle_in_transaction_session_timeout: string }>(
      sql`show idle_in_transaction_session_timeout`,
    );
    expect(st!.statement_timeout).toBe('15s');
    expect(it!.idle_in_transaction_session_timeout).toBe('30s');
  });
});
