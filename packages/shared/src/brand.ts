import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/*
 * Logo-ul produsului: un folder din brand/ ales prin setarea PRODUCT_BRAND (ex. „sesizo”).
 * Doar pe server (citește de pe disc). Se servesc DOAR fișierele de pe lista de mai jos, deci o
 * adresă inventată (ex. „../.env”) nu poate citi altceva.
 */

export const BRAND_FILES = [
  'logo.svg',
  'logo-alb.svg',
  'logo-compact.svg',
  'logo-mono.svg',
  'icon.svg',
  'icon-alb.svg',
  'icon-mono.svg',
  'app-icon.svg',
  'app-icon-albastru.svg',
] as const;
export type BrandFile = (typeof BRAND_FILES)[number];

const BRAND_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;

/** Numele folderului din setare, sau null dacă lipsește ori nu e un nume simplu. */
export function brandId(value: string | undefined): string | null {
  const v = value?.trim();
  return v && BRAND_ID.test(v) ? v : null;
}

export function isBrandFile(file: string): file is BrandFile {
  return (BRAND_FILES as readonly string[]).includes(file);
}

/** Conținutul fișierului, sau null (folder sau fișier inexistent ori nepermis). */
export async function readBrandFile(
  dir: string,
  brand: string | null,
  file: string,
): Promise<Buffer | null> {
  if (!brand || !BRAND_ID.test(brand) || !isBrandFile(file)) return null;
  try {
    return await readFile(join(dir, brand, file));
  } catch {
    return null;
  }
}

/** Antetele răspunsului: imagine SVG, păstrată o zi în browser, fără niciun script. */
export const BRAND_HEADERS = {
  'Content-Type': 'image/svg+xml',
  'Cache-Control': 'public, max-age=86400',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'X-Content-Type-Options': 'nosniff',
} as const;
