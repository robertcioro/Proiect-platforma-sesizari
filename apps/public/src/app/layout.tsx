import '@sesizo/ui/styles.css';
import './app.css';
import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { productBrand, productName } from '../lib/config';
import { AccountBar } from './AccountBar';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('app');
  return {
    title: t('title', { product: await productName() }),
    description: t('description'),
    // Iconița din tabul browserului: simbolul din logo, dacă e configurat.
    ...((await productBrand()) ? { icons: { icon: '/brand/icon.svg' } } : {}),
  };
}

// Fără blocarea zoom-ului: cetățenii trebuie să poată mări textul (WCAG 1.4.4).
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#1f4fd8',
};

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
        <NextIntlClientProvider>
          <AccountBar />
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
