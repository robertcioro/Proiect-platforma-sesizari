import { resolve } from 'node:path';
import { BRAND_HEADERS, readBrandFile } from '@sesizo/shared/brand';
import { productBrand } from '../../../lib/config';

/** Fișierele logo-ului produsului (/brand/logo-compact.svg etc.), din folderul ales în setări. */
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  // Pe server (container): BRAND_DIR; local: folderul brand/ din rădăcina proiectului.
  const dir = process.env.BRAND_DIR ?? resolve(process.cwd(), '../../brand');
  const data = await readBrandFile(dir, await productBrand(), file);
  if (!data) return new Response('Nu există.', { status: 404 });
  return new Response(new Uint8Array(data), { headers: BRAND_HEADERS });
}
