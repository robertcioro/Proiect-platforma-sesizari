import 'server-only';
import { brandId } from '@sesizo/shared/brand';
import { connection } from 'next/server';

/** Numele produsului vine din configurare (PRODUCT_NAME), citit la fiecare cerere (nu la compilare). */
export async function productName(): Promise<string> {
  await connection();
  const name = process.env.PRODUCT_NAME;
  if (!name) throw new Error('Lipsește PRODUCT_NAME în .env');
  return name;
}

export function apiInternalUrl(): string {
  return process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:3001';
}

/** Adresa portalului cetățenilor (pentru linkuri din panou); null dacă nu e configurată. */
export async function publicBaseUrl(): Promise<string | null> {
  await connection();
  return process.env.PUBLIC_BASE_URL?.replace(/\/$/, '') || null;
}

/**
 * Logo-ul produsului: folderul din brand/ ales prin PRODUCT_BRAND (ex. „sesizo”); null = fără
 * logo (se afișează doar numele). Citit la fiecare cerere, ca numele.
 */
export async function productBrand(): Promise<string | null> {
  await connection();
  return brandId(process.env.PRODUCT_BRAND);
}
