import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/client.ts';
import { userRecoveryCodes, users } from '../src/schema.ts';
import { DEMO } from '../src/seed.ts';
import { testUrls } from './env.ts';

let app: Db;
let owner: Db;
const closers: Array<() => Promise<void>> = [];

beforeAll(() => {
  const a = createDb(testUrls().app, { max: 1 });
  const o = createDb(testUrls().owner, { max: 1 });
  app = a.db;
  owner = o.db;
  closers.push(a.close, o.close);
});

afterAll(async () => {
  await Promise.all(closers.map((c) => c()));
});

describe('codurile de recuperare: izolare între primării', () => {
  it('fiecare primărie vede doar codurile oamenilor ei și nu poate scrie la alta', async () => {
    const [b] = await owner
      .insert(users)
      .values({
        institutionId: DEMO.south.institutionId,
        role: 'operator',
        name: 'Test Coduri',
        email: `coduri-${Date.now()}@demo-sud.example.test`,
      })
      .returning();
    await owner.insert(userRecoveryCodes).values({
      institutionId: DEMO.south.institutionId,
      userId: b!.id,
      codeHash: `h-${Date.now()}`,
    });
    const seen = await withTenant(app, DEMO.north.institutionId, (tx) =>
      tx.select().from(userRecoveryCodes),
    );
    expect(seen.every((r) => r.institutionId === DEMO.north.institutionId)).toBe(true);
    await expect(
      withTenant(app, DEMO.north.institutionId, (tx) =>
        tx.insert(userRecoveryCodes).values({
          institutionId: DEMO.south.institutionId,
          userId: b!.id,
          codeHash: 'altul',
        }),
      ),
    ).rejects.toThrow();
  });
});
