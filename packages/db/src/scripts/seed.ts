import { createDb } from '../client.ts';
import { seedDemo } from '../seed.ts';
import { requireEnv } from './env.ts';

const { db, close } = createDb(requireEnv('DATABASE_URL_OWNER'), { max: 1 });
try {
  const { inserted } = await seedDemo(db);
  console.log(inserted ? 'Datele demo au fost adăugate.' : 'Datele demo existau deja.');
} finally {
  await close();
}
