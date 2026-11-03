import type { NextConfig } from 'next';
import { staticSecurityHeaders } from '@sesizo/shared';
import createNextIntlPlugin from 'next-intl/plugin';

// Site-ul de prezentare (sesizo.com). Setările locale sunt în .env de la rădăcina monorepo-ului.
try {
  process.loadEnvFile(new URL('../../.env', import.meta.url));
} catch {
  // În CI/producție variabilele vin din mediu.
}

const apiUrl = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:3001';

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  // Pentru server (deploy/Dockerfile): un folder de sine stătător, cu doar fișierele necesare.
  ...(process.env.NEXT_OUTPUT === 'standalone'
    ? {
        output: 'standalone' as const,
        outputFileTracingRoot: new URL('../../', import.meta.url).pathname,
      }
    : {}),
  transpilePackages: ['@sesizo/ui'],
  poweredByHeader: false,
  allowedDevOrigins: process.env.DEV_ALLOWED_ORIGINS?.split(',').filter(Boolean) ?? [],
  // Antete de securitate pentru orice răspuns (CSP-ul cu nonce vine din src/proxy.ts).
  async headers() {
    return [
      {
        source: '/:path*',
        headers: staticSecurityHeaders('camera=(), microphone=(), geolocation=(), payment=()'),
      },
    ];
  },
  // Doar cele două rute ale formularului „Cere o demonstrație” ajung la API (restul API-ului, nu).
  async rewrites() {
    return [
      { source: '/api/public/challenge', destination: `${apiUrl}/public/challenge` },
      { source: '/api/public/demo-requests', destination: `${apiUrl}/public/demo-requests` },
    ];
  },
};

export default createNextIntlPlugin()(nextConfig);
