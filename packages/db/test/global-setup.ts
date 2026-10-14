import { sql } from 'drizzle-orm';
import { createDb } from '../src/client.ts';
import { runMigrations } from '../src/migrate.ts';
import { seedDemo } from '../src/seed.ts';
import { testUrls } from './env.ts';

// Recreează baza de test de la zero, aplică migrațiile și datele demo.
export default async function setup() {
  const urls = testUrls();
  const { db, close } = createDb(urls.owner, { max: 1 });
  try {
    await db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
    await db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
    await db.execute(sql`CREATE SCHEMA public`);
  } finally {
    await close();
  }

  await runMigrations(urls.owner);

  const seeded = createDb(urls.owner, { max: 1 });
  try {
    await seedDemo(seeded.db);
  } finally {
    await seeded.close();
  }
}
