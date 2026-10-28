import '@sesizo/ui/styles.css';
import './app.css';
import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { productBrand, productName } from '../lib/config';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('app');
  return {
    title: t('title', { product: await productName() }),
    robots: { index: false },
    // Iconița din tabul browserului: simbolul din logo, dacă e configurat.
    ...((await productBrand()) ? { icons: { icon: '/brand/icon.svg' } } : {}),
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Fiecare pagină e generată la cerere: așa primește cheia unică (nonce) din CSP (src/proxy.ts).
  await connection();
  const locale = await getLocale();
  const t = await getTranslations('app');
  return (
    <html lang={locale}>
      <body>
        <a href="#continut" className="ui-skip-link">
          {t('skipToContent')}
        </a>
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
