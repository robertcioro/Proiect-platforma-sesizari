import '@sesizo/ui/styles.css';
import './site.css';
import type { Metadata, Viewport } from 'next';
import { Plus_Jakarta_Sans, Sora } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { productBrand, productName } from '../lib/config';

// Fonturile se descarcă la compilare și se servesc de pe site (fără cereri către Google în browser).
const sora = Sora({
  subsets: ['latin', 'latin-ext'],
  weight: ['600', '700', '800'],
  variable: '--font-sora',
});
const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin', 'latin-ext'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-jakarta',
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('meta');
  return {
    title: t('title', { product: await productName() }),
    description: t('description'),
    ...((await productBrand()) ? { icons: { icon: '/brand/icon.svg' } } : {}),
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#f7f8fb',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Fiecare pagină e generată la cerere: așa primește cheia unică (nonce) din CSP (src/proxy.ts).
  await connection();
  const locale = await getLocale();
  const t = await getTranslations('meta');
  return (
    <html lang={locale} className={`${sora.variable} ${jakarta.variable}`}>
      <body>
        <a href="#continut" className="ui-skip-link">
          {t('skipToContent')}
        </a>
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
