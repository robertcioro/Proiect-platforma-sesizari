import { defineConfig } from 'vitest/config';

// Local: variabilele vin din .env de la rădăcină. În CI: din mediu.
try {
  process.loadEnvFile(new URL('../../.env', import.meta.url));
} catch {
  // Fără .env: se folosesc variabilele de mediu existente.
}

export default defineConfig({
  test: {
    globalSetup: ['./test/global-setup.ts'],
    // Testele folosesc aceeași bază de date de test: rulăm fișierele pe rând.
    fileParallelism: false,
  },
});
