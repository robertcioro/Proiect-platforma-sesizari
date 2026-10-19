import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/client.ts';
import { sessions, users } from '../src/schema.ts';
import { DEMO, demoEmail } from '../src/seed.ts';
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

async function insertSession(
  values: Partial<typeof sessions.$inferInsert> & { tokenHash: string },
) {
  await owner.insert(sessions).values({
    userId: A.operatorId,
    institutionId: A.institutionId,
    state: 'active',
    expiresAt: new Date(Date.now() + 60_000),
    ...values,
  });
}

function resolve(tokenHash: string) {
  return app.execute<{ session_id: string; institution_id: string; role: string }>(
    sql`select * from auth_resolve_session(${tokenHash})`,
  );
}

describe('auth_find_login_candidate', () => {
  it('găsește contul după email (fără diferențe de litere), fără context de instituție', async () => {
    const rows = await app.execute(
      sql`select * from auth_find_login_candidate(${demoEmail(A, 'operator').toUpperCase()})`,
    );
    expect(rows).toHaveLength(1);
    // Întoarce doar câmpurile strict necesare pentru login.
    expect(Object.keys(rows[0]!).sort()).toEqual(['institution_id', 'password_hash', 'user_id']);
    expect(rows[0]!.institution_id).toBe(A.institutionId);
  });

  it('nu întoarce nimic pentru un email inexistent', async () => {
    const rows = await app.execute(
      sql`select * from auth_find_login_candidate('nimeni@example.test')`,
    );
    expect(rows).toHaveLength(0);
  });

  it('super_admin aparține doar instituției interne „Platformă” (regulă impusă de bază)', async () => {
    // Fără instituție sau într-o primărie: refuzat de baza de date.
    await expect(
      owner.insert(users).values({
        institutionId: A.institutionId,
        role: 'super_admin',
        name: 'Super Admin Greșit',
        email: 'super-gresit@platforma.example.test',
      }),
    ).rejects.toThrow();
    // Un admin obișnuit nu poate sta în instituția „Platformă”.
    await expect(
      owner.insert(users).values({
        institutionId: PLATFORM_INSTITUTION_ID,
        role: 'admin',
        name: 'Admin Greșit',
        email: 'admin-gresit@platforma.example.test',
      }),
    ).rejects.toThrow();

    await owner.insert(users).values({
      institutionId: PLATFORM_INSTITUTION_ID,
      role: 'super_admin',
      name: 'Super Admin Demo',
      email: 'super@platforma.example.test',
    });
    const rows = await app.execute(
      sql`select * from auth_find_login_candidate('super@platforma.example.test')`,
    );
    expect(rows).toEqual([expect.objectContaining({ institution_id: PLATFORM_INSTITUTION_ID })]);
  });
});

describe('auth_resolve_session', () => {
  it('găsește o sesiune validă și instituția ei', async () => {
    await insertSession({ tokenHash: 'hash-valid' });
    const rows = await resolve('hash-valid');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ institution_id: A.institutionId, role: 'operator' });
  });

  it('ignoră sesiunile revocate, expirate sau ale conturilor dezactivate', async () => {
    await insertSession({ tokenHash: 'hash-revocat', revokedAt: new Date() });
    await insertSession({ tokenHash: 'hash-expirat', expiresAt: new Date(Date.now() - 1000) });
    await insertSession({ tokenHash: 'hash-inactiv', userId: A.fieldWorkerId });
    await owner.update(users).set({ isActive: false }).where(eq(users.id, A.fieldWorkerId));
    try {
      expect(await resolve('hash-revocat')).toHaveLength(0);
      expect(await resolve('hash-expirat')).toHaveLength(0);
      expect(await resolve('hash-inactiv')).toHaveLength(0);
    } finally {
      await owner.update(users).set({ isActive: true }).where(eq(users.id, A.fieldWorkerId));
    }
  });

  it('o sesiune nu poate aparține unui utilizator din altă instituție', async () => {
    await expect(
      insertSession({ tokenHash: 'hash-amestecat', userId: B.operatorId }),
    ).rejects.toSatisfy((e: unknown) =>
      /foreign key/.test(`${(e as Error).message} ${(e as { cause?: Error }).cause?.message}`),
    );
  });

  it('sesiunile lui B nu sunt vizibile pentru A prin RLS', async () => {
    await owner.insert(sessions).values({
      tokenHash: 'hash-b',
      userId: B.operatorId,
      institutionId: B.institutionId,
      state: 'active',
      expiresAt: new Date(Date.now() + 60_000),
    });
    const seen = await withTenant(app, A.institutionId, (tx) =>
      tx.select().from(sessions).where(eq(sessions.tokenHash, 'hash-b')),
    );
    expect(seen).toHaveLength(0);
  });
});

describe('gardian funcții privilegiate', () => {
  it('singurele funcții SECURITY DEFINER sunt cele de autentificare și cele publice, aprobate explicit', async () => {
    const rows = await owner.execute<{ proname: string }>(sql`
      SELECT p.proname FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.prosecdef
      ORDER BY p.proname
    `);
    expect(rows.map((r) => r.proname)).toEqual([
      'auth_find_invitation',
      'auth_find_login_candidate',
      'auth_resolve_session',
      'public_find_institution',
      'public_find_report',
      'public_list_institutions',
      'system_institution_ids',
    ]);
  });
});
