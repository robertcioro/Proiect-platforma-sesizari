import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

// Setările locale sunt în .env de la rădăcina monorepo-ului.
try {
  process.loadEnvFile(new URL('../../.env', import.meta.url));
} catch {
  // În CI/producție variabilele vin din mediu.
}

const apiUrl = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:3001';

const nextConfig: NextConfig = {
  // Testele end-to-end compilează separat (.next-e2e), cu adresa API-ului de test.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  transpilePackages: ['@sesizo/ui'],
  poweredByHeader: false,
  // Browserul vorbește doar cu această aplicație: /api/* este trimis mai departe către API.
  // Așa cookie-ul de sesiune rămâne pe același domeniu (SameSite=Strict) și nu e nevoie de CORS.
  // În producție, același lucru îl face reverse proxy-ul (Caddy/Nginx).
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/:path*` }];
  },
};

export default createNextIntlPlugin()(nextConfig);
