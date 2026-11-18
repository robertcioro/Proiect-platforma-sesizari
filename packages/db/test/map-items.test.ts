import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/client.ts';
import { citySubscriptions, mapItems } from '../src/schema.ts';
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

const item = (institutionId: string, over: Partial<typeof mapItems.$inferInsert> = {}) => ({
  institutionId,
  kind: 'works' as const,
  title: 'Asfaltare strada Morii',
  location: { x: 21.22, y: 45.75 },
  ...over,
});

async function expectRejected(p: Promise<unknown>, pattern: RegExp) {
  await expect(p).rejects.toSatisfy((e: unknown) => {
    const err = e as { message?: string; cause?: { message?: string; constraint_name?: string } };
    return pattern.test(
      `${err.message ?? ''} ${err.cause?.message ?? ''} ${err.cause?.constraint_name ?? ''}`,
    );
  });
}

describe('harta orașului: izolare și reguli', () => {
  it('fiecare primărie își vede doar punctele ei și nu poate scrie la alta', async () => {
    await owner.insert(mapItems).values(item(DEMO.south.institutionId, { title: 'Al sudului' }));
    const seen = await withTenant(app, DEMO.north.institutionId, async (tx) => {
      await tx.insert(mapItems).values(item(DEMO.north.institutionId));
      return tx.select().from(mapItems);
    });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((r) => r.institutionId === DEMO.north.institutionId)).toBe(true);
    await expectRejected(
      withTenant(app, DEMO.north.institutionId, (tx) =>
        tx.insert(mapItems).values(item(DEMO.south.institutionId)),
      ),
      /row-level security/,
    );
  });

  it('avaria are ce e afectat (și doar ea); zona și perioada au limite; nu se șterg', async () => {
    const north = DEMO.north.institutionId;
    const insert = (over: Partial<typeof mapItems.$inferInsert>) =>
      withTenant(app, north, (tx) => tx.insert(mapItems).values(item(north, over)));
    await expectRejected(insert({ kind: 'outage' }), /map_items_utility/);
    await expectRejected(insert({ kind: 'works', utility: 'water' }), /map_items_utility/);
    await expectRejected(insert({ kind: 'outage', utility: 'lava' }), /map_items_utility/);
    await expectRejected(insert({ radiusMeters: 5 }), /map_items_radius/);
    await expectRejected(
      insert({ startsAt: new Date('2030-01-02'), endsAt: new Date('2030-01-01') }),
      /map_items_period/,
    );
    await insert({ kind: 'outage', utility: 'water', radiusMeters: 300, title: 'Fără apă' });
    await expectRejected(
      withTenant(app, north, (tx) => tx.delete(mapItems).where(eq(mapItems.institutionId, north))),
      /permission denied/,
    );
  });

  it('abonările: doar la primăria lor; raza și tipurile au limite', async () => {
    const sub = (
      institutionId: string,
      over: Partial<typeof citySubscriptions.$inferInsert> = {},
    ) => ({
      institutionId,
      email: 'ana@exemplu.test',
      location: { x: 21.22, y: 45.75 },
      radiusMeters: 500,
      kinds: ['outage'],
      expiresAt: new Date(Date.now() + 86_400_000),
      ...over,
    });
    await owner.insert(citySubscriptions).values(sub(DEMO.south.institutionId));
    const seen = await withTenant(app, DEMO.north.institutionId, async (tx) => {
      await tx.insert(citySubscriptions).values(sub(DEMO.north.institutionId));
      return tx.select().from(citySubscriptions);
    });
    expect(seen.every((r) => r.institutionId === DEMO.north.institutionId)).toBe(true);
    await expectRejected(
      withTenant(app, DEMO.north.institutionId, (tx) =>
        tx.insert(citySubscriptions).values(sub(DEMO.south.institutionId)),
      ),
      /row-level security/,
    );
    const north = DEMO.north.institutionId;
    const insert = (over: Partial<typeof citySubscriptions.$inferInsert>) =>
      withTenant(app, north, (tx) => tx.insert(citySubscriptions).values(sub(north, over)));
    await expectRejected(insert({ radiusMeters: 20 }), /city_subscriptions_radius/);
    await expectRejected(insert({ kinds: [] }), /city_subscriptions_kinds/);
    await expectRejected(insert({ kinds: ['lava'] }), /city_subscriptions_kinds/);
  });
});
