/*
 * Antetele de securitate ale aplicațiilor web (portal și panou), aceleași în ambele.
 * - CSP cu „nonce” (unic la fiecare cerere): doar scripturile aplicației rulează; un script
 *   injectat de un atacator (XSS) e blocat.
 * - Pagina nu poate fi încărcată în alt site (frame-ancestors / X-Frame-Options: „clickjacking”).
 */

export interface CspOptions {
  nonce: string;
  /** În dezvoltare React are nevoie de „eval” (mesaje de eroare detaliate). */
  dev: boolean;
  /** Pe HTTPS cerem browserului să încarce totul tot prin HTTPS. */
  https: boolean;
  /** Serverul de plăci pentru hartă (ex. NEXT_PUBLIC_MAP_TILE_URL). */
  tileUrl?: string | undefined;
  /** Altă adresă spre care pagina poate trimite formulare (ex. căutarea de pe site → portal). */
  formTarget?: string | undefined;
}

/** Originea unei adrese http(s) (ex. „https://sesizo.ro”), sau null dacă nu e validă. */
function httpOrigin(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch {
    return null;
  }
}

const DEFAULT_TILE_ORIGIN = 'https://tile.openstreetmap.org';

/** Originea serverului de plăci (ex. „https://tile.openstreetmap.org”), din șablonul URL. */
export function tileOrigin(tileUrl: string | undefined): string {
  if (!tileUrl) return DEFAULT_TILE_ORIGIN;
  try {
    // Șablonul are acolade ({z}/{x}/{y}): le înlocuim ca să fie un URL valid.
    const u = new URL(tileUrl.replace(/\{[^}]+\}/g, '0'));
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : DEFAULT_TILE_ORIGIN;
  } catch {
    return DEFAULT_TILE_ORIGIN;
  }
}

/**
 * Harta ca fișier PMTiles pe alt domeniu (ex. un CDN): browserul îl citește cu fetch, deci
 * trebuie permis la connect-src. Pe același domeniu („/date-harta/…”) ajunge „'self'”.
 */
export function pmtilesOrigin(tileUrl: string | undefined): string | null {
  if (!tileUrl || !/\.pmtiles(\?|$)/.test(tileUrl)) return null;
  return httpOrigin(tileUrl);
}

export function contentSecurityPolicy(o: CspOptions): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${o.nonce}' 'strict-dynamic'${o.dev ? " 'unsafe-eval'" : ''}`,
    // Stiluri scrise direct în pagină (culorile instituției, harta): permise; nu pot rula cod.
    "style-src 'self' 'unsafe-inline'",
    // blob: previzualizarea pozei înainte de trimitere; data: codul QR pentru 2FA.
    `img-src 'self' blob: data: ${tileOrigin(o.tileUrl)}`,
    "font-src 'self'",
    `connect-src 'self'${pmtilesOrigin(o.tileUrl) ? ` ${pmtilesOrigin(o.tileUrl)}` : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    `form-action 'self'${httpOrigin(o.formTarget) ? ` ${httpOrigin(o.formTarget)}` : ''}`,
    "frame-ancestors 'none'",
    ...(o.https ? ['upgrade-insecure-requests'] : []),
  ];
  return directives.join('; ');
}

/** Antetele fixe (aceleași pentru orice pagină), puse din next.config. */
export function staticSecurityHeaders(permissions: string): Array<{ key: string; value: string }> {
  return [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: permissions },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    // Resursele noastre (pagini, poze, stemă) nu pot fi încărcate de alte site-uri.
    { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  ];
}
