import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, withTenant, type Db } from '../src/client.ts';
import { DEMO } from '../src/seed.ts';
import { testUrls } from './env.ts';

let app: Db;
let owner: Db;
const closers: Array<() => Promise<void>> = [];

beforeAll(() => {
  const a = createDb(testUrls().app, { max: 2 });
  const o = createDb(testUrls().owner, { max: 1 });
  app = a.db;
  owner = o.db;
  closers.push(a.close, o.close);
});
afterAll(async () => {
  for (const c of closers) await c();
});

const write = (institutionId: string, action: string) =>
  withTenant(app, institutionId, (tx) =>
    tx.execute<{ id: number }>(sql`
      insert into audit_log (institution_id, action, entity_type, metadata)
      values (${institutionId}, ${action}, 'test', '{"x":1}'::jsonb) returning id`),
  ).then((r) => Number(r[0]!.id));

const verify = (institutionId: string) =>
  withTenant(app, institutionId, (tx) =>
    tx.execute<{ checked: number; broken_id: number | null }>(
      sql`select checked::int, broken_id::int from audit_verify_chain()`,
    ),
  ).then((r) => r[0]!);

const row = (id: number) =>
  owner
    .execute<{ prev_hash: string | null; row_hash: string | null; chain_seq: number | null }>(
      sql`select prev_hash, row_hash, chain_seq from audit_log where id = ${id}`,
    )
    .then((r) => r[0]!);

describe('jurnalul de audit: lanțul de amprente', () => {
  it('fiecare rând nou intră în lanț, legat de rândul anterior al aceleiași instituții', async () => {
    const a = await write(DEMO.north.institutionId, 'test.chain.a');
    await write(DEMO.south.institutionId, 'test.chain.other');
    const b = await write(DEMO.north.institutionId, 'test.chain.b');
    const [ra, rb] = [await row(a), await row(b)];
    expect(ra.row_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rb.prev_hash).toBe(ra.row_hash);
    expect(await verify(DEMO.north.institutionId)).toMatchObject({ broken_id: null });
  });

  it('într-o tranzacție anulată, rândul nu ajunge nici în jurnal, nici în lanț', async () => {
    await expect(
      withTenant(app, DEMO.north.institutionId, async (tx) => {
        await tx.execute(sql`insert into audit_log (institution_id, action, entity_type)
          values (${DEMO.north.institutionId}, 'test.chain.rollback', 'test')`);
        throw new Error('anulat');
      }),
    ).rejects.toThrow('anulat');
    expect(await verify(DEMO.north.institutionId)).toMatchObject({ broken_id: null });
  });

  it('aplicația nu poate rescrie amprentele (nu are drept de modificare pe jurnal)', async () => {
    const id = await write(DEMO.north.institutionId, 'test.chain.app');
    await expect(
      withTenant(app, DEMO.north.institutionId, (tx) =>
        tx.execute(sql`update audit_log set row_hash = 'x' where id = ${id}`),
      ),
    ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/permission denied/) } });
  });

  it('o modificare făcută direct în bază (cu drepturi de proprietar) e descoperită', async () => {
    // O instituție doar pentru acest test, ca stricarea lanțului să nu afecteze alte teste.
    const [inst] = await owner.execute<{ id: string }>(sql`
      insert into institutions (slug, name) values (${`lant-${Date.now()}`}, 'Primăria Lanț')
      returning id`);
    const id = inst!.id;
    await write(id, 'test.chain.1');
    const victim = await write(id, 'test.chain.2');
    await write(id, 'test.chain.3');
    expect(await verify(id)).toEqual({ checked: 3, broken_id: null });

    await owner.execute(sql`update audit_log set metadata = '{"x":2}'::jsonb where id = ${victim}`);
    expect(await verify(id)).toEqual({ checked: 2, broken_id: victim });

    // La fel, o ștergere: rândul următor nu se mai leagă de cel dinainte.
    await owner.execute(sql`update audit_log set metadata = '{"x":1}'::jsonb where id = ${victim}`);
    expect(await verify(id)).toMatchObject({ broken_id: null });
    await owner.execute(sql`delete from audit_log where id = ${victim}`);
    expect((await verify(id)).broken_id).not.toBeNull();
  });

  it('un cont șters (autorul devine gol) nu strică lanțul: amprenta folosește copia fixă', async () => {
    const [u] = await owner.execute<{ id: string }>(sql`
      insert into users (institution_id, role, name, email)
      values (${DEMO.north.institutionId}, 'operator', 'Temporar', ${`tmp-${Date.now()}@example.test`})
      returning id`);
    await withTenant(app, DEMO.north.institutionId, (tx) =>
      tx.execute(sql`insert into audit_log (institution_id, actor_user_id, action, entity_type)
        values (${DEMO.north.institutionId}, ${u!.id}, 'test.chain.actor', 'test')`),
    );
    await owner.execute(sql`delete from users where id = ${u!.id}`);
    expect(await verify(DEMO.north.institutionId)).toMatchObject({ broken_id: null });
  });
});
