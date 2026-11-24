import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// Local: setările din .env de la rădăcină. În CI: din mediu.
try {
  process.loadEnvFile(new URL('../.env', import.meta.url));
} catch {
  // ignorat
}

// Porturi separate de cele de dezvoltare (3000–3002), ca testele să meargă și cu `pnpm dev` pornit.
export const PORTS = { public: 4000, api: 4001, staff: 4002, site: 4004 } as const;

const testDbApp = process.env.TEST_DATABASE_URL_APP;
if (!testDbApp?.includes('_test')) throw new Error('Lipsește TEST_DATABASE_URL_APP (bază *_test).');

const common = {
  PRODUCT_NAME: process.env.PRODUCT_NAME ?? 'Sesizo',
  NEXT_TELEMETRY_DISABLED: '1',
};

const nextApp = (dir: string, port: number) => ({
  // Compilare separată (.next-e2e) cu adresa API-ului de test, apoi pornire în mod producție.
  command: `pnpm exec next build && pnpm exec next start --hostname 127.0.0.1 --port ${port}`,
  cwd: `../apps/${dir}`,
  url: `http://127.0.0.1:${port}`,
  timeout: 240_000,
  reuseExistingServer: false,
  env: {
    ...common,
    NEXT_DIST_DIR: '.next-e2e',
    API_INTERNAL_URL: `http://127.0.0.1:${PORTS.api}`,
  },
});

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'retain-on-failure',
    locale: 'ro-RO',
    timezoneId: 'Europe/Bucharest',
  },
  projects: [
    // Cetățeanul: telefon (portalul e gândit întâi pentru mobil).
    { name: 'public-mobil', testMatch: /public\..*spec\.ts/, use: { ...devices['Pixel 7'] } },
    // Personalul: desktop.
    {
      name: 'staff-desktop',
      testMatch: /staff\..*spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    // Site-ul de prezentare: desktop (telefonul e verificat în același test, cu alt ecran).
    { name: 'site-desktop', testMatch: /site\..*spec\.ts/, use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: [
    {
      command: 'pnpm build && node dist/main.js',
      cwd: '../apps/api',
      url: `http://127.0.0.1:${PORTS.api}/health`,
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        ...common,
        NODE_ENV: 'test',
        API_PORT: String(PORTS.api),
        DATABASE_URL_APP: testDbApp,
        TOTP_ENCRYPTION_KEY: process.env.TOTP_ENCRYPTION_KEY ?? '',
        LOGIN_RATE_LIMIT_PER_MINUTE: '1000',
        REPORT_RATE_LIMIT_PER_HOUR: '1000',
        VERIFY_RATE_LIMIT_PER_HOUR: '1000',
        REPORTS_PER_EMAIL_PER_DAY: '1000',
        MESSAGES_PER_INSTITUTION_PER_HOUR: '100000',
        // Emailurile merg în Mailpit (docker compose), unde testele citesc codurile.
        MAIL_MODE: 'smtp',
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: '1025',
        PUBLIC_BASE_URL: `http://127.0.0.1:${PORTS.public}`,
        STAFF_BASE_URL: `http://127.0.0.1:${PORTS.staff}`,
        STORAGE_DIR: mkdtempSync(join(tmpdir(), 'sesizo-e2e-uploads-')),
      },
    },
    nextApp('public', PORTS.public),
    // Panoul: linkurile spre portal (lista goală, butonul și codul QR pentru site).
    {
      ...nextApp('staff', PORTS.staff),
      env: {
        ...nextApp('staff', PORTS.staff).env,
        PUBLIC_BASE_URL: `http://127.0.0.1:${PORTS.public}`,
      },
    },
    // Site-ul de prezentare: căutarea duce în portalul de test.
    {
      ...nextApp('site', PORTS.site),
      env: {
        ...nextApp('site', PORTS.site).env,
        PUBLIC_BASE_URL: `http://127.0.0.1:${PORTS.public}`,
        STAFF_BASE_URL: `http://127.0.0.1:${PORTS.staff}`,
        SITE_CONTACT_EMAIL: 'contact@example.test',
        SITE_CONTACT_FORM: 'on',
      },
    },
  ],
});
