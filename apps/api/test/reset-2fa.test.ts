import type { INestApplication } from '@nestjs/common';
import { createDb, schema, type Db } from '@sesizo/db';
import { testDatabaseUrls } from '@sesizo/db/testing';
import { PLATFORM_INSTITUTION_ID, type StaffRole } from '@sesizo/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetTwoFactor } from '../src/auth/reset-2fa.js';
import type { AppConfig } from '../src/config.js';
import { createUser, DEMO, loginFully, ownerDb, startApp } from './helpers.js';

let app: INestApplication;
let server: unknown;
let config: AppConfig;
let owner: Db;
let closeOwner: () => Promise<void>;
// Comanda din terminal se conectează ca aplicația (rolul fără drepturi speciale).
let appDb: Db;
let closeApp: () => Promise<void>;

beforeAll(async () => {
  ({ app, server, config } = await startApp());
  ({ db: owner, close: closeOwner } = ownerDb());
  ({ db: appDb, close: closeApp } = createDb(testDatabaseUrls().app, { max: 1 }));
});

afterAll(async () => {
  await app.close();
  await closeOwner();
  await closeApp();
});

const userRow = async (id: string) =>
  (await owner.select().from(schema.users).where(eq(schema.users.id, id)))[0]!;

describe('resetarea 2FA din terminal', () => {
  it('angajat al unei primării: 2FA șters, sesiunile închise, în jurnalul primăriei', async () => {
    const user = await createUser(owner, config, { role: 'admin', withTotp: true });
    const agent = await loginFully(server, user);
    await agent.get('/auth/me').expect(200);

    const result = await resetTwoFactor(appDb, user.email.toUpperCase());
    expect(result).toMatchObject({ role: 'admin', institutionId: DEMO.north.institutionId });

    const row = await userRow(user.id);
    expect(row.totpEnabledAt).toBeNull();
    expect(row.totpSecretEnc).toBeNull();
    await agent.get('/auth/me').expect(401);
    const [audit] = await owner
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.entityId, user.id), eq(schema.auditLog.action, 'user.2fa_reset')),
      );
    expect(audit).toMatchObject({
      institutionId: DEMO.north.institutionId,
      metadata: { via: 'terminal', passkeys: 0 },
    });
  });

  it('proprietarul platformei (deasupra lui nu e niciun admin)', async () => {
    const email = `proprietar-${Date.now()}@example.test`;
    const [row] = await owner
      .insert(schema.users)
      .values({
        institutionId: PLATFORM_INSTITUTION_ID,
        role: 'super_admin' as StaffRole,
        name: 'Proprietar Test',
        email,
        passwordHash: 'x',
        totpEnabledAt: new Date(),
      })
      .returning({ id: schema.users.id });
    const result = await resetTwoFactor(appDb, email, { passkeys: true });
    expect(result).toMatchObject({ role: 'super_admin', institutionId: PLATFORM_INSTITUTION_ID });
    expect((await userRow(row!.id)).totpEnabledAt).toBeNull();
  });

  it('email necunoscut: nu schimbă nimic', async () => {
    expect(await resetTwoFactor(appDb, 'nimeni@example.test')).toBeNull();
  });
});
