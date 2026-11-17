import '@sesizo/ui/styles.css';
import './app.css';
import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { THEME_COOKIE, themeAttribute, themeFromCookie } from '@sesizo/ui';
import { cookies } from 'next/headers';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { productBrand, productName } from '../lib/config';
import { ThemeSwitch } from '@sesizo/ui/theme-switch';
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
  // Aspectul ales (Luminos / Întunecat); fără alegere: ca dispozitivul.
  const theme = themeFromCookie((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang={locale} data-theme={themeAttribute(theme)}>
      <body>
        <a href="#continut" className="ui-skip-link">
          {t('skipToContent')}
        </a>
        <NextIntlClientProvider>
          <AccountBar />
          {children}
          <aside className="theme-bar" aria-label={t('themeLegend')}>
            <ThemeSwitch
              initial={theme}
              labels={{
                legend: t('themeLegend'),
                auto: t('themeAuto'),
                light: t('themeLight'),
                dark: t('themeDark'),
              }}
            />
          </aside>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
