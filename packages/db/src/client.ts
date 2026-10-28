import { sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.ts';

export type Db = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createDb(
  url: string,
  options: { max?: number; statementTimeoutMs?: number; idleInTransactionMs?: number } = {},
) {
  const client = postgres(url, {
    max: options.max ?? 10,
    onnotice: () => {},
    // Limite pe fiecare conexiune: o interogare scăpată de sub control sau o tranzacție uitată
    // deschisă nu pot ține baza ocupată (protecție la blocaje și la încercări de suprasolicitare).
    connection: {
      ...(options.statementTimeoutMs ? { statement_timeout: options.statementTimeoutMs } : {}),
      ...(options.idleInTransactionMs
        ? { idle_in_transaction_session_timeout: options.idleInTransactionMs }
        : {}),
    },
  });
  const db: Db = drizzle(client, { schema });
  return { db, close: () => client.end() };
}

/**
 * Singurul mod permis de a lucra cu date de tenant.
 * Deschide o tranzacție și setează instituția curentă doar pentru ea
 * (set_config(..., true) = local tranzacției), deci contextul nu „scapă”
 * către alte cereri care refolosesc aceeași conexiune.
 */
export async function withTenant<T>(
  db: Db,
  institutionId: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  if (!UUID_RE.test(institutionId)) {
    throw new Error('withTenant: institutionId trebuie să fie un UUID valid');
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.institution_id', ${institutionId}, true)`);
    return fn(tx);
  });
}

/**
 * Schimbă instituția curentă în interiorul unei tranzacții deja deschise cu withTenant.
 * Doar pentru operațiile proprietarului platformei care trebuie să fie „totul sau nimic”
 * (ex. instituție nouă + categorii + primul admin). RLS se aplică pentru noua instituție.
 */
export async function switchTenant(tx: Tx, institutionId: string): Promise<void> {
  if (!UUID_RE.test(institutionId)) {
    throw new Error('switchTenant: institutionId trebuie să fie un UUID valid');
  }
  await tx.execute(sql`select set_config('app.institution_id', ${institutionId}, true)`);
}
