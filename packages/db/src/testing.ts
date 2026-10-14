import { sql } from 'drizzle-orm';
import { createDb } from './client.ts';
import { runMigrations } from './migrate.ts';
import { seedDemo } from './seed.ts';

export { DEMO, DEMO_CATEGORIES, DEMO_TEMPLATES, demoEmail, type DemoInstitution } from './seed.ts';

/** Citește URL-urile bazei de test și refuză orice bază care nu se termină în _test. */
export function testDatabaseUrls() {
  const owner = process.env.TEST_DATABASE_URL_OWNER;
  const app = process.env.TEST_DATABASE_URL_APP;
  if (!owner || !app) {
    throw new Error('Lipsesc TEST_DATABASE_URL_OWNER / TEST_DATABASE_URL_APP (vezi .env.example).');
  }
  // Plasă de siguranță: testele golesc baza de date.
  for (const url of [owner, app]) {
    if (!new URL(url).pathname.endsWith('_test')) {
      throw new Error(`Refuz să rulez testele pe o bază care nu se termină în _test: ${url}`);
    }
  }
  return { owner, app };
}

/** Recreează baza de test de la zero: migrații + date demo. */
export async function resetTestDatabase(options: { passwordHash?: string } = {}) {
  const urls = testDatabaseUrls();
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
    await seedDemo(seeded.db, options);
  } finally {
    await seeded.close();
  }
}
