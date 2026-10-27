import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/client.ts';
import { DEMO } from '../src/seed.ts';
import { testUrls } from './env.ts';

let app: Db;
let close: () => Promise<void>;

beforeAll(() => {
  const c = createDb(testUrls().app, { max: 1 });
  app = c.db;
  close = c.close;
});
afterAll(async () => {
  await close();
});

describe('comparația anonimă (platform_benchmarks)', () => {
  it('oricine citește; doar contextul „Platformă” scrie', async () => {
    await expect(
      withTenant(app, DEMO.north.institutionId, (tx) =>
        tx.execute(sql`insert into platform_benchmarks (metric, institutions, mean, p25, p50, p75)
          values ('test-rls', 3, 1, 1, 1, 1)`),
      ),
    ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/row-level security/) } });

    await withTenant(app, PLATFORM_INSTITUTION_ID, (tx) =>
      tx.execute(sql`insert into platform_benchmarks (metric, institutions, mean, p25, p50, p75)
        values ('test-rls', 3, 1, 1, 1, 1) on conflict (metric) do nothing`),
    );
    const seen = await withTenant(app, DEMO.north.institutionId, (tx) =>
      tx.execute<{ metric: string }>(
        sql`select metric from platform_benchmarks where metric = 'test-rls'`,
      ),
    );
    expect(seen).toHaveLength(1);
    await withTenant(app, PLATFORM_INSTITUTION_ID, (tx) =>
      tx.execute(sql`delete from platform_benchmarks where metric = 'test-rls'`),
    );
  });
});
