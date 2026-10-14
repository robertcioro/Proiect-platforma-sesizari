import { createDb } from '../client.ts';
import { hashPassword } from '../password.ts';
import { seedDemo } from '../seed.ts';
import { requireEnv } from './env.ts';

const { db, close } = createDb(requireEnv('DATABASE_URL_OWNER'), { max: 1 });
try {
  const passwordHash = await hashPassword(requireEnv('DEMO_USER_PASSWORD'));
  const { inserted } = await seedDemo(db, { passwordHash });
  console.log(inserted ? 'Datele demo au fost adăugate.' : 'Datele demo erau deja complete.');
} finally {
  await close();
}
