import 'server-only';

/** Numele produsului vine din configurare (PRODUCT_NAME), nu e scris în cod. */
export function productName(): string {
  const name = process.env.PRODUCT_NAME;
  if (!name) throw new Error('Lipsește PRODUCT_NAME în .env');
  return name;
}

export function apiInternalUrl(): string {
  return process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:3001';
}
