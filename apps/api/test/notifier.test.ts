import type { INestApplication } from '@nestjs/common';
import { schema, type Db } from '@sesizo/db';
import { and, count, eq, gt, ne, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIMIT_ALERT_KIND, Notifier } from '../src/mail/notifier.js';
import { createUser, DEMO, ownerDb, sentMail, startApp, testConfig } from './helpers.js';

const { notifications } = schema;

let db: Db;
let closeDb: () => Promise<void>;
const apps: INestApplication[] = [];

beforeAll(() => {
  ({ db, close: closeDb } = ownerDb());
});

afterAll(async () => {
  for (const app of apps) await app.close();
  await closeDb();
});

const msg = (to: string) => ({ to, subject: 'Test', text: 'Test', html: '<p>Test</p>' });
const uniq = (tag: string) =>
  `${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`;

async function rows(where: ReturnType<typeof eq>) {
  return db.select().from(notifications).where(where);
}

describe('trimiterea mesajelor', () => {
  it('cu cheie de unicitate, același mesaj pleacă o singură dată; categoria se păstrează', async () => {
    const { app } = await startApp();
    apps.push(app);
    const notifier = app.get(Notifier);
    const to = uniq('dedupe');
    const key = `test:${to}`;
    const opts = {
      institutionId: DEMO.north.institutionId,
      reportId: null,
      kind: 'test_reminder',
      category: 'informative' as const,
      dedupeKey: key,
    };
    // Două trimiteri simultane (ex. două servere): tot una pleacă.
    const results = await Promise.all([notifier.send(opts, msg(to)), notifier.send(opts, msg(to))]);
    expect(results).toEqual([true, true]);
    await notifier.send(opts, msg(to));
    expect(sentMail(app).sent.filter((m) => m.to === to)).toHaveLength(1);
    const saved = await rows(eq(notifications.dedupeKey, key));
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ status: 'sent', category: 'informative' });

    // Aceeași cheie la altă primărie e alt mesaj.
    await notifier.send({ ...opts, institutionId: DEMO.south.institutionId }, msg(to));
    expect(sentMail(app).sent.filter((m) => m.to === to)).toHaveLength(2);
  });

  it('peste limita pe oră: mesajul nu pleacă, adminii primesc o singură alertă', async () => {
    const institutionId = DEMO.south.institutionId;
    const admin = await createUser(db, testConfig(), {
      role: 'admin',
      institution: DEMO.south,
    });
    const [{ n } = { n: 0 }] = await db
      .select({ n: count() })
      .from(notifications)
      .where(
        and(
          eq(notifications.institutionId, institutionId),
          gt(notifications.createdAt, sql`now() - interval '1 hour'`),
          ne(notifications.kind, LIMIT_ALERT_KIND),
        ),
      );
    const { app } = await startApp({ MESSAGES_PER_INSTITUTION_PER_HOUR: String(n + 2) });
    apps.push(app);
    const notifier = app.get(Notifier);
    const opts = { institutionId, reportId: null, kind: 'test' };
    const to = [uniq('l1'), uniq('l2'), uniq('l3'), uniq('l4')];
    expect(await notifier.send(opts, msg(to[0]!))).toBe(true);
    expect(await notifier.send(opts, msg(to[1]!))).toBe(true);
    expect(await notifier.send(opts, msg(to[2]!))).toBe(false);
    expect(await notifier.send(opts, msg(to[3]!))).toBe(false);

    const mail = sentMail(app);
    expect(mail.lastTo(to[2]!)).toBeUndefined();
    const blocked = await rows(eq(notifications.recipient, to[2]!));
    expect(blocked[0]).toMatchObject({ status: 'failed', error: 'rate_limited' });

    // Alerta pleacă în fundal: așteptăm puțin.
    for (let i = 0; i < 50 && mail.sent.filter((m) => m.to === admin.email).length < 1; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    await new Promise((r) => setTimeout(r, 200));
    expect(mail.sent.filter((m) => m.to === admin.email)).toHaveLength(1);
  });
});
