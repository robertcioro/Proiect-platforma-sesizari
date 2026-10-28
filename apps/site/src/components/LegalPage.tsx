import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { productBrand, productName } from '../lib/config';
import { Footer, Header } from './sections';

/** Paginile legale: deocamdată doar titlul și o notă, până primim textele de la jurist. */
export async function LegalPage({
  titleKey,
}: {
  titleKey: 'privacyTitle' | 'termsTitle' | 'legalInfoTitle';
}) {
  const t = await getTranslations('legal');
  const brand = { name: await productName(), hasLogo: Boolean(await productBrand()) };
  return (
    <div className="site">
      <Header brand={brand} />
      <main id="continut" className="wrap legal-page">
        <h1 className="section-title">{t(titleKey)}</h1>
        <p className="section-lead">{t('pending')}</p>
        <Link href="/">{t('back')}</Link>
      </main>
      <Footer brand={brand} />
    </div>
  );
}
