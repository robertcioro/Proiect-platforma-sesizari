import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

/** Paginile unei primării: subsol cu informațiile despre datele personale (pe fiecare pagină). */
export default async function InstitutionLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const t = await getTranslations('privacy');
  return (
    <>
      {children}
      <footer className="site-footer">
        <Link href={`/${slug}/date-personale`}>{t('footerLink')}</Link>
      </footer>
    </>
  );
}
