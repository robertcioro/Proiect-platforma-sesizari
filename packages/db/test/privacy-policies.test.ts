import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/client.ts';
import { attachments, reportNotes, reports, users } from '../src/schema.ts';
import { DEMO } from '../src/seed.ts';
import { testUrls } from './env.ts';

const A = DEMO.north;

let app: Db;
let owner: Db;
let closeApp: () => Promise<void>;
let closeOwner: () => Promise<void>;
let reportId: string;

beforeAll(async () => {
  ({ db: app, close: closeApp } = createDb(testUrls().app, { max: 1 }));
  ({ db: owner, close: closeOwner } = createDb(testUrls().owner, { max: 1 }));
  reportId = randomUUID();
  await owner.insert(reports).values({
    id: reportId,
    institutionId: A.institutionId,
    code: `SZ-2099-${String(Date.now()).slice(-6)}`,
    categoryId: A.categoryId,
    location: { x: 21.2, y: 45.7 },
    dueAt: new Date(Date.now() + 86_400_000),
  });
});

afterAll(async () => {
  await closeApp();
  await closeOwner();
});

describe('ștergerea datelor personale: drepturi înguste', () => {
  it('pozele: doar cele ale cetățeanului se pot șterge, nu cele ale echipei', async () => {
    const photo = (kind: 'citizen' | 'after') => ({
      institutionId: A.institutionId,
      reportId,
      kind,
      storageKey: `${A.institutionId}/${reportId}/${randomUUID()}.jpg`,
      contentType: 'image/jpeg',
      sizeBytes: 1,
      width: 1,
      height: 1,
    });
    const [citizen] = await owner.insert(attachments).values(photo('citizen')).returning();
    const [after] = await owner.insert(attachments).values(photo('after')).returning();

    const deleted = await withTenant(app, A.institutionId, (tx) =>
      tx.delete(attachments).where(eq(attachments.reportId, reportId)).returning(),
    );
    expect(deleted.map((d) => d.id)).toEqual([citizen!.id]);
    const left = await owner.select().from(attachments).where(eq(attachments.reportId, reportId));
    expect(left.map((d) => d.id)).toEqual([after!.id]);
  });

  it('notițele: doar cele scrise de cetățean, nu cele ale personalului', async () => {
    const [staff] = await owner
      .select({ id: users.id })
      .from(users)
      .where(eq(users.institutionId, A.institutionId))
      .limit(1);
    await owner.insert(reportNotes).values([
      {
        institutionId: A.institutionId,
        reportId,
        authorUserId: null,
        text: 'comentariul cetățeanului',
      },
      { institutionId: A.institutionId, reportId, authorUserId: staff!.id, text: 'notiță internă' },
    ]);
    const deleted = await withTenant(app, A.institutionId, (tx) =>
      tx.delete(reportNotes).where(eq(reportNotes.reportId, reportId)).returning(),
    );
    expect(deleted.map((d) => d.text)).toEqual(['comentariul cetățeanului']);
  });

  it('altă instituție nu poate șterge nimic', async () => {
    await owner.insert(reportNotes).values({
      institutionId: A.institutionId,
      reportId,
      authorUserId: null,
      text: 'alt comentariu',
    });
    const deleted = await withTenant(app, DEMO.south.institutionId, (tx) =>
      tx.delete(reportNotes).where(eq(reportNotes.reportId, reportId)).returning(),
    );
    expect(deleted).toEqual([]);
  });
});
