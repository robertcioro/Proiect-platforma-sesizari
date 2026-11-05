import { randomUUID } from 'node:crypto';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/client.ts';
import { citizenAccounts, reports, reportStatusHistory, reportSupporters } from '../src/schema.ts';
import { DEMO, type DemoInstitution } from '../src/seed.ts';
import { testUrls } from './env.ts';

const A = DEMO.north;
const B = DEMO.south;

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

let seq = 0;
async function addReport(inst: DemoInstitution, email: string, confirmed = true) {
  const id = randomUUID();
  seq += 1;
  await owner.insert(reports).values({
    id,
    institutionId: inst.institutionId,
    code: `SZ-2098-${String(Date.now() + seq).slice(-6)}`,
    categoryId: inst.categoryId,
    location: { x: 21.2, y: 45.7 },
    dueAt: new Date(Date.now() + 86_400_000),
    reporterEmail: email,
    addressText: 'Str. Exemplu 1',
    emailConfirmedAt: confirmed ? new Date() : null,
  });
  return id;
}

async function addAccount(email: string, verified = true) {
  const [acc] = await owner
    .insert(citizenAccounts)
    .values({
      email,
      name: 'Ana Test',
      passwordHash: 'x',
      emailVerifiedAt: verified ? new Date() : null,
    })
    .returning();
  return acc!.id;
}

const uniqueEmail = () => `cetatean-${randomUUID().slice(0, 8)}@exemplu.test`;

describe('conturile cetățenilor: izolare', () => {
  it('primăriile nu văd conturile; doar contextul platformei', async () => {
    const email = uniqueEmail();
    await addAccount(email);
    const fromInstitution = await withTenant(app, A.institutionId, (tx) =>
      tx.select().from(citizenAccounts).where(eq(citizenAccounts.email, email)),
    );
    expect(fromInstitution).toHaveLength(0);
    const fromPlatform = await withTenant(app, PLATFORM_INSTITUTION_ID, (tx) =>
      tx.select().from(citizenAccounts).where(eq(citizenAccounts.email, email)),
    );
    expect(fromPlatform).toHaveLength(1);
  });

  it('o primărie nu poate crea un cont de cetățean (nici cu instituția ei)', async () => {
    await expect(
      withTenant(app, A.institutionId, (tx) =>
        tx.insert(citizenAccounts).values({
          institutionId: A.institutionId,
          email: uniqueEmail(),
          name: 'Intrus',
          passwordHash: 'x',
        }),
      ),
    ).rejects.toThrow();
  });

  it('același email nu poate avea două conturi (fără diferențe de litere)', async () => {
    const email = uniqueEmail();
    await addAccount(email);
    await expect(addAccount(email.toUpperCase())).rejects.toThrow();
  });
});

describe('citizen_link_reports', () => {
  it('leagă doar sesizările confirmate ale adresei contului, la toate primăriile', async () => {
    const email = uniqueEmail();
    const inA = await addReport(A, email);
    const inB = await addReport(B, email.toUpperCase());
    const unconfirmed = await addReport(A, email, false);
    const other = await addReport(A, uniqueEmail());
    const account = await addAccount(email);

    const [res] = await app.execute<{ n: number }>(
      sql`select citizen_link_reports(${account}) as n`,
    );
    expect(res!.n).toBe(2);
    const linked = await owner
      .select({ id: reports.id, acc: reports.citizenAccountId })
      .from(reports)
      .where(sql`${reports.id} in (${inA}, ${inB}, ${unconfirmed}, ${other})`);
    const byId = Object.fromEntries(linked.map((r) => [r.id, r.acc]));
    expect(byId[inA]).toBe(account);
    expect(byId[inB]).toBe(account);
    expect(byId[unconfirmed]).toBeNull();
    expect(byId[other]).toBeNull();
  });

  it('un cont neconfirmat nu leagă nimic', async () => {
    const email = uniqueEmail();
    const r = await addReport(A, email);
    const account = await addAccount(email, false);
    const [res] = await app.execute<{ n: number }>(
      sql`select citizen_link_reports(${account}) as n`,
    );
    expect(res!.n).toBe(0);
    const [row] = await owner.select().from(reports).where(eq(reports.id, r));
    expect(row!.citizenAccountId).toBeNull();
  });

  it('leagă și susținerile adresei', async () => {
    const email = uniqueEmail();
    const r = await addReport(B, uniqueEmail());
    await owner
      .insert(reportSupporters)
      .values({ institutionId: B.institutionId, reportId: r, email });
    const account = await addAccount(email);
    await app.execute(sql`select citizen_link_reports(${account})`);
    const [s] = await owner.select().from(reportSupporters).where(eq(reportSupporters.reportId, r));
    expect(s!.citizenAccountId).toBe(account);
  });
});

describe('citizen_history', () => {
  it('istoricul la toate primăriile, cu faptele pentru puncte; adresa doar la cele proprii', async () => {
    const email = uniqueEmail();
    const account = await addAccount(email);
    const own = await addReport(A, email);
    const supported = await addReport(B, uniqueEmail());
    await owner.insert(reportSupporters).values({
      institutionId: B.institutionId,
      reportId: supported,
      email,
      citizenAccountId: account,
    });
    await app.execute(sql`select citizen_link_reports(${account})`);
    await owner.insert(reportStatusHistory).values([
      { institutionId: A.institutionId, reportId: own, fromStatus: 'new', toStatus: 'assigned' },
      {
        institutionId: A.institutionId,
        reportId: own,
        fromStatus: 'assigned',
        toStatus: 'resolved',
      },
    ]);
    await owner
      .update(reports)
      .set({ status: 'closed', citizenFeedback: 'satisfied' })
      .where(eq(reports.id, own));

    const rows = await app.execute<{
      role: string;
      report_id: string;
      institution_slug: string;
      address_text: string | null;
      was_validated: boolean;
      was_resolved: boolean;
      gave_feedback: boolean;
    }>(sql`select * from citizen_history(${account})`);
    expect(rows).toHaveLength(2);
    const mine = rows.find((r) => r.report_id === own)!;
    expect(mine).toMatchObject({
      role: 'reporter',
      institution_slug: A.slug,
      address_text: 'Str. Exemplu 1',
      was_validated: true,
      was_resolved: true,
      gave_feedback: true,
    });
    const theirs = rows.find((r) => r.report_id === supported)!;
    expect(theirs).toMatchObject({
      role: 'supporter',
      institution_slug: B.slug,
      address_text: null,
      was_validated: false,
      was_resolved: false,
      gave_feedback: false,
    });
  });

  it('ștergerea contului desface legăturile (și la primăriile unde aplicația nu are context)', async () => {
    const email = uniqueEmail();
    const r = await addReport(B, email);
    const account = await addAccount(email);
    await app.execute(sql`select citizen_link_reports(${account})`);
    await withTenant(app, PLATFORM_INSTITUTION_ID, (tx) =>
      tx.delete(citizenAccounts).where(eq(citizenAccounts.id, account)),
    );
    const [row] = await owner.select().from(reports).where(eq(reports.id, r));
    expect(row!.citizenAccountId).toBeNull();
    expect(row!.reporterEmail).toBe(email);
  });
});
