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

describe('funcțiile platformei (super_admin)', () => {
  // Eroarea din PostgreSQL vine „împachetată” de Drizzle (în `cause`).
  const denied = (p: Promise<unknown>) =>
    expect(p).rejects.toMatchObject({
      cause: { message: expect.stringMatching(/Doar pentru proprietarul platformei/) },
    });

  it('refuză în afara contextului „Platformă” (ex. din contextul unei primării)', async () => {
    await denied(app.execute(sql`select * from platform_list_institutions()`));
    await denied(
      withTenant(app, A.institutionId, (tx) =>
        tx.execute(sql`select platform_create_institution('noua', 'Nouă', '{}'::jsonb)`),
      ),
    );
  });

  it('în contextul „Platformă”: listează instituțiile (fără ea însăși) și creează una nouă', async () => {
    const slug = `test-${Date.now()}`;
    const id = await withTenant(app, PLATFORM_INSTITUTION_ID, async (tx) => {
      const [row] = await tx.execute<{ id: string }>(
        sql`select platform_create_institution(${slug}, 'Primăria Test', '{"map":{"lat":45,"lng":21,"zoom":13}}'::jsonb) as id`,
      );
      return row!.id;
    });
    const list = await withTenant(app, PLATFORM_INSTITUTION_ID, (tx) =>
      tx.execute<{ id: string; slug: string; staff_count: number }>(
        sql`select * from platform_list_institutions()`,
      ),
    );
    expect(list.map((r) => r.slug)).toContain(slug);
    expect(list.map((r) => r.id)).not.toContain(PLATFORM_INSTITUTION_ID);
    expect(list.find((r) => r.id === id)).toMatchObject({ staff_count: 0 });

    for (const bad of ['platforma', 'Cu Spatii', '-x', 'a'.repeat(61)]) {
      await expect(
        withTenant(app, PLATFORM_INSTITUTION_ID, (tx) =>
          tx.execute(sql`select platform_create_institution(${bad}, 'X', '{}'::jsonb)`),
        ),
      ).rejects.toThrow();
    }
  });

  it('funcțiile instituției: doar platforma le schimbă; aplicația nu poate scrie direct coloana', async () => {
    const slug = `functii-${Date.now()}`;
    const id = await withTenant(app, PLATFORM_INSTITUTION_ID, async (tx) => {
      const [row] = await tx.execute<{ id: string }>(
        sql`select platform_create_institution(${slug}, 'Primăria Funcții', '{}'::jsonb) as id`,
      );
      return row!.id;
    });
    const [set] = await withTenant(app, PLATFORM_INSTITUTION_ID, (tx) =>
      tx.execute<{ f: Record<string, boolean> }>(
        sql`select platform_set_features(${id}, '{"fieldTeam":false}'::jsonb) as f`,
      ),
    );
    expect(set!.f).toEqual({ fieldTeam: false });
    // Din contextul instituției: citire da, modificare nu.
    const [seen] = await withTenant(app, id, (tx) =>
      tx.execute<{ features: Record<string, boolean> }>(
        sql`select features from institutions where id = ${id}`,
      ),
    );
    expect(seen!.features).toEqual({ fieldTeam: false });
    await expect(
      withTenant(app, id, (tx) =>
        tx.execute(sql`update institutions set features = '{}'::jsonb where id = ${id}`),
      ),
    ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/permission denied/) } });
    await denied(
      withTenant(app, id, (tx) =>
        tx.execute(sql`select platform_set_features(${id}, '{}'::jsonb)`),
      ),
    );
    // Platforma însăși nu are funcții de instituție.
    await expect(
      withTenant(app, PLATFORM_INSTITUTION_ID, (tx) =>
        tx.execute(sql`select platform_set_features(${PLATFORM_INSTITUTION_ID}, '{}'::jsonb)`),
      ),
    ).rejects.toThrow();
  });
});

describe('schimbarea emailului: funcțiile fără sesiune', () => {
  it('„adresă folosită?” răspunde doar da/nu, în orice instituție, fără alte date', async () => {
    const [used] = await app.execute<{ used: boolean }>(
      sql`select auth_email_in_use(${demoEmail(B, 'operator').toUpperCase()}) as used`,
    );
    expect(used).toEqual({ used: true });
    const [free] = await app.execute<{ used: boolean }>(
      sql`select auth_email_in_use(${`nimeni-${Date.now()}@exemplu.test`}) as used`,
    );
    expect(free).toEqual({ used: false });
  });

  it('un token necunoscut nu găsește nimic', async () => {
    const rows = await app.execute(sql`select * from auth_find_email_change('nu-exista')`);
    expect([...rows]).toEqual([]);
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
      // Lanțul jurnalului de audit (amprente; vezi audit-chain.test.ts).
      'audit_chain_link',
      'audit_verify_chain',
      // Schimbarea emailului din „Contul meu” (linkul de confirmare; adresă deja folosită?).
      'auth_email_in_use',
      'auth_find_email_change',
      'auth_find_invitation',
      'auth_find_login_candidate',
      'auth_resolve_session',
      // Contul de cetățean: legarea sesizărilor vechi și istoricul la toate primăriile.
      'citizen_history',
      'citizen_link_reports',
      'platform_create_institution',
      'platform_launch_institution',
      'platform_list_institutions',
      'platform_set_features',
      'platform_set_suspended',
      'public_find_institution',
      'public_find_report',
      'public_list_institutions',
      'system_institution_ids',
    ]);
  });
});
