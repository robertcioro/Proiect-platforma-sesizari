import { defineConfig } from 'drizzle-kit';

// Folosit doar pentru a genera fișierele de migrație din schema.ts.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema.ts',
  out: './drizzle',
  casing: 'snake_case',
});
