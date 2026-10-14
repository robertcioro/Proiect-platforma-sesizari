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
  // Doar pentru probe pe telefon prin tunel (ex. „*.trycloudflare.com”); gol în mod normal.
  allowedDevOrigins: process.env.DEV_ALLOWED_ORIGINS?.split(',').filter(Boolean) ?? [],
  // La fel ca în apps/staff: /api/* către API, pe același domeniu (fără CORS).
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/:path*` }];
  },
};

export default createNextIntlPlugin()(nextConfig);
