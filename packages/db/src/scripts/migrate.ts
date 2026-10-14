import { runMigrations } from '../migrate.ts';
import { requireEnv } from './env.ts';

await runMigrations(requireEnv('DATABASE_URL_OWNER'));
console.log('Migrațiile au fost aplicate.');
