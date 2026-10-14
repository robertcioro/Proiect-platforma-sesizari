import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { createDb } from './client.ts';

const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

/** Aplică migrațiile. Se rulează DOAR cu conexiunea proprietarului (OWNER). */
export async function runMigrations(ownerUrl: string): Promise<void> {
  const { db, close } = createDb(ownerUrl, { max: 1 });
  try {
    await migrate(db, { migrationsFolder });
  } finally {
    await close();
  }
}
