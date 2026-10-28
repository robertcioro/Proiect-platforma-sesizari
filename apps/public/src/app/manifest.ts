import type { MetadataRoute } from 'next';
import { productBrand, productName } from '../lib/config';

// Manifest PWA: permite „Adaugă pe ecranul principal” pe telefon, cu iconița din logo (dacă e configurat).
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const name = await productName();
  return {
    name,
    short_name: name,
    lang: 'ro',
    start_url: '/',
    display: 'standalone',
    background_color: '#f4f6f8',
    theme_color: '#1f4fd8',
    ...((await productBrand())
      ? { icons: [{ src: '/brand/app-icon-albastru.svg', sizes: 'any', type: 'image/svg+xml' }] }
      : {}),
  };
}
