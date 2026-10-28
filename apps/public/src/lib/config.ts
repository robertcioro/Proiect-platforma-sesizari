import 'server-only';
import { brandId } from '@sesizo/shared/brand';
import { connection } from 'next/server';

/**
 * Numele produsului vine din configurare (PRODUCT_NAME), nu e scris în cod.
 * connection(): citit la fiecare cerere, nu „înghețat” la compilare,
 * deci se poate schimba fără o nouă compilare.
 */
export async function productName(): Promise<string> {
  await connection();
  const name = process.env.PRODUCT_NAME;
  if (!name) throw new Error('Lipsește PRODUCT_NAME în .env');
  return name;
}

/**
 * Logo-ul produsului: folderul din brand/ ales prin PRODUCT_BRAND (ex. „sesizo”); null = fără
 * logo (se afișează doar numele). Citit la fiecare cerere, ca numele.
 */
export async function productBrand(): Promise<string | null> {
  await connection();
  return brandId(process.env.PRODUCT_BRAND);
}
