import 'server-only';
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
