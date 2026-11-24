import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../src/client.ts';
import { reports } from '../src/schema.ts';
import { DEMO } from '../src/seed.ts';
import { testUrls } from './env.ts';

let owner: Db;
let close: () => Promise<void>;

beforeAll(() => {
  const o = createDb(testUrls().owner, { max: 1 });
  owner = o.db;
  close = o.close;
});

afterAll(async () => {
  await close();
});

const report = (over: Partial<typeof reports.$inferInsert> = {}) => ({
  institutionId: DEMO.north.institutionId,
  code: `SZ-T-${randomUUID().slice(0, 8)}`,
  categoryId: DEMO.north.categoryId,
  location: { x: 21.22, y: 45.75 },
  dueAt: new Date(),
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

describe('calea sesizării: portal sau primită de funcționar', () => {
  it('online: fără funcționar și fără telefon; implicit „online”', async () => {
    const [r] = await owner.insert(reports).values(report()).returning();
    expect(r!.channel).toBe('online');
    await expectRejected(
      owner.insert(reports).values(report({ reporterPhone: '0721000000' })),
      /reports_channel_staff/,
    );
    await expectRejected(
      owner.insert(reports).values(report({ createdByUserId: DEMO.north.operatorId })),
      /reports_channel_staff/,
    );
  });

  it('primită de funcționar: cu funcționarul (din aceeași primărie) și telefon valid', async () => {
    const [r] = await owner
      .insert(reports)
      .values(
        report({
          channel: 'phone',
          createdByUserId: DEMO.north.operatorId,
          reporterPhone: '+40721000000',
        }),
      )
      .returning();
    expect(r!.reporterPhone).toBe('+40721000000');
    await expectRejected(
      owner.insert(reports).values(report({ channel: 'counter' })),
      /reports_channel_staff/,
    );
    // Funcționarul altei primării nu poate apărea ca autor.
    await expectRejected(
      owner
        .insert(reports)
        .values(report({ channel: 'paper', createdByUserId: DEMO.south.operatorId })),
      /reports_created_by_same_institution_fk/,
    );
    for (const bad of ['0721 000 000', '12345', 'abc0721000']) {
      await expectRejected(
        owner.insert(reports).values(
          report({
            channel: 'phone',
            createdByUserId: DEMO.north.operatorId,
            reporterPhone: bad,
          }),
        ),
        /reports_reporter_phone_format/,
      );
    }
    await expectRejected(
      owner.insert(reports).values(report({ channel: 'fax' as never })),
      /reports_channel/,
    );
    await owner.delete(reports).where(eq(reports.id, r!.id));
  });
});
