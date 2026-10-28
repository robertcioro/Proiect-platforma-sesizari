import { contentSecurityPolicy } from '@sesizo/shared';
import { NextResponse, type NextRequest } from 'next/server';

/**
 * La fiecare pagină: o cheie unică (nonce) pentru scripturi și politica de securitate a
 * conținutului (CSP). Next.js pune automat cheia pe scripturile lui; orice alt script e blocat.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = contentSecurityPolicy({
    nonce,
    dev: process.env.NODE_ENV === 'development',
    https:
      request.nextUrl.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https',
    // Căutarea „Vrei să faci o sesizare?” duce în portal (alt domeniu).
    formTarget: process.env.PUBLIC_BASE_URL,
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [
    {
      // Fără /api (răspunsurile API au antetele lor) și fără fișierele statice.
      source: '/((?!api|brand/|_next/static|_next/image|favicon.ico|manifest.webmanifest).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
