import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Local: variabilele vin din .env de la rădăcină. În CI: din mediu.
try {
  process.loadEnvFile(new URL('../../.env', import.meta.url));
} catch {
  // Fără .env: se folosesc variabilele de mediu existente.
}

export default defineConfig({
  // SWC înțelege decoratorii NestJS (inclusiv metadatele pentru injectarea dependențelor).
  plugins: [
    swc.vite({
      jsc: {
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
        target: 'es2023',
        keepClassNames: true,
      },
      module: { type: 'es6' },
    }),
  ],
  test: {
    globalSetup: ['./test/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
