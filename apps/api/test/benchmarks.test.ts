import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import type { DemoInstitution } from '@sesizo/db/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { position, quantile, summarize } from '../src/benchmarks.js';
import type { AppConfig } from '../src/config.js';
import { PlatformStatsService } from '../src/platform/platform-stats.service.js';
import { createUser, loginFully, ownerDb, startApp } from './helpers.js';

describe('comparația anonimă: calcule', () => {
  it('praguri (25/50/75%) și poziția, ținând cont că la timp mai puțin e mai bine', () => {
    expect(quantile([1, 2, 3, 4, 5], 0.5)).toBe(3);
    expect(quantile([1, 2, 3, 4], 0.25)).toBe(1.8);
    const days = summarize([2, 4, 6, 8, 10]);
    expect(days).toMatchObject({ institutions: 5, mean: 6, p25: 4, p50: 6, p75: 8 });
    expect(position('avgDays', 3, days)).toBe('top');
    expect(position('avgDays', 5, days)).toBe('aboveMedian');
    expect(position('avgDays', 7, days)).toBe('belowMedian');
    expect(position('avgDays', 9, days)).toBe('bottom');
    const rate = summarize([50, 60, 70, 80, 90]);
    expect(position('onTimeRate', 85, rate)).toBe('top');
    expect(position('onTimeRate', 55, rate)).toBe('bottom');
  });
});

describe('comparația anonimă: în panoul primăriei', () => {
  let app: INestApplication;
  let config: AppConfig;
  let server: unknown;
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

  /** O instituție cu o sesizare rezolvată în `days` zile (la termen). */
  async function institutionResolvingIn(days: number) {
    const institutionId = randomUUID();
    await db.insert(schema.institutions).values({
      id: institutionId,
      slug: `comparatie-${days}-${Date.now()}`,
      name: `Primăria ${days}`,
    });
    const [c] = await db
      .insert(schema.categories)
      .values({ institutionId, name: 'Drumuri', slaHours: 720 })
      .returning({ id: schema.categories.id });
    const id = randomUUID();
    await db.execute(sql`
      INSERT INTO reports (id, institution_id, code, category_id, location, reporter_email,
        email_confirmed_at, status, due_at, created_at)
      VALUES (${id}, ${institutionId}, ${`SZ-2026-9${days}`}, ${c!.id},
        ST_SetSRID(ST_MakePoint(21.2, 45.7), 4326), 'x@example.test', now(), 'resolved',
        now() + interval '20 days', now() - ${`${days} days`}::interval)
    `);
    await db.insert(schema.reportStatusHistory).values({
      institutionId,
      reportId: id,
      fromStatus: 'in_progress',
      toStatus: 'resolved',
    });
    return { institutionId, slug: `x`, categoryId: c!.id } as unknown as DemoInstitution;
  }

  it('cu cel puțin 3 primării: pragurile platformei și poziția proprie, fără nume', async () => {
    const fast = await institutionResolvingIn(1);
    await institutionResolvingIn(5);
    await institutionResolvingIn(9);
    expect(await app.get(PlatformStatsService).benchmarks()).toBeGreaterThan(0);

    const admin = await loginFully(
      server,
      await createUser(db, config, { institution: fast, role: 'admin', withTotp: true }),
    );
    const d = (await admin.get('/admin/dashboard').expect(200)).body;
    const avg = d.benchmark.metrics.find((m: { metric: string }) => m.metric === 'avgDays');
    expect(avg).toMatchObject({ value: 1, lowerIsBetter: true, position: 'top' });
    expect(avg.platform.institutions).toBeGreaterThanOrEqual(3);
    expect(Object.keys(avg.platform).sort()).toEqual(['institutions', 'p25', 'p50', 'p75']);
    expect(JSON.stringify(d.benchmark)).not.toContain('Primăria');
  });
});
