import 'server-only';
import { brandId } from '@sesizo/shared/brand';
import { connection } from 'next/server';

/*
 * Setările site-ului de prezentare, citite la fiecare cerere (se schimbă fără o nouă compilare).
 * Nimic din ce ține de produs (nume, logo, adrese) nu e scris în cod.
 */

export async function productName(): Promise<string> {
  await connection();
  const name = process.env.PRODUCT_NAME;
  if (!name) throw new Error('Lipsește PRODUCT_NAME în .env');
  return name;
}

/** Folderul logo-ului din brand/ (PRODUCT_BRAND); null = fără logo, doar numele. */
export async function productBrand(): Promise<string | null> {
  await connection();
  return brandId(process.env.PRODUCT_BRAND);
}

/**
 * O adresă din setări, fără „/” la final. Local (dezvoltare), lipsa ei înseamnă aplicația de pe
 * calculator (aceleași valori implicite ca în API); în producție, lipsa înseamnă „indisponibil”.
 */
function baseUrl(value: string | undefined, devDefault: string): string | null {
  const v = value?.trim().replace(/\/$/, '');
  if (v) return v;
  return process.env.NODE_ENV === 'production' ? null : devDefault;
}

/** Portalul cetățenilor, pentru „Vrei să faci o sesizare?” (PUBLIC_BASE_URL). */
export async function portalUrl(): Promise<string | null> {
  await connection();
  return baseUrl(process.env.PUBLIC_BASE_URL, 'http://127.0.0.1:3000');
}

/** Adresa de contact afișată pe site (SITE_CONTACT_EMAIL); null = nu se afișează. */
export async function contactEmail(): Promise<string | null> {
  await connection();
  const v = process.env.SITE_CONTACT_EMAIL?.trim();
  return v && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
}

/**
 * Formularul „Cere o demonstrație” (SITE_CONTACT_FORM=on). Se pornește pe site-ul real doar
 * după ce politica de confidențialitate are textul final; până atunci se afișează doar emailul.
 */
export async function contactFormEnabled(): Promise<boolean> {
  await connection();
  return process.env.SITE_CONTACT_FORM?.trim() === 'on';
}

/** Panoul instituțiilor (STAFF_BASE_URL), pentru „Intră în cont” → „Lucrez la o instituție”. */
export async function staffUrl(): Promise<string | null> {
  await connection();
  return baseUrl(process.env.STAFF_BASE_URL, 'http://127.0.0.1:3002');
}
