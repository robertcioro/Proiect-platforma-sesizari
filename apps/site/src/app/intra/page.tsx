import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { Footer, Header } from '../../components/sections';
import { portalUrl, productBrand, productName, staffUrl } from '../../lib/config';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('login');
  return { title: `${t('title')} – ${await productName()}` };
}

/** „Intră în cont”: cetățenii merg la contul lor din portal, personalul la panoul instituției. */
export default async function LoginChoicePage() {
  const t = await getTranslations('login');
  const brand = { name: await productName(), hasLogo: Boolean(await productBrand()) };
  const [portal, staff] = await Promise.all([portalUrl(), staffUrl()]);
  return (
    <div className="site">
      <Header brand={brand} />
      <main id="continut" className="wrap login-choice">
        <h1 className="section-title">{t('title')}</h1>
        <p className="section-lead">{t('lead')}</p>
        <div className="login-choice__grid">
          <section className="card login-choice__card" aria-labelledby="cetatean">
            <h2 id="cetatean">{t('citizenTitle')}</h2>
            <p>{t('citizenText')}</p>
            {portal ? (
              <div className="login-choice__actions">
                <a className="btn btn--primary" href={`${portal}/cont/intra`}>
                  {t('citizenLogin')}
                </a>
                <a className="btn btn--light" href={`${portal}/cont/inregistrare`}>
                  {t('citizenRegister')}
                </a>
              </div>
            ) : (
              <p>{t('unavailable')}</p>
            )}
          </section>
          <section className="card login-choice__card" aria-labelledby="institutie">
            <h2 id="institutie">{t('staffTitle')}</h2>
            <p>{t('staffText')}</p>
            {staff ? (
              <div className="login-choice__actions">
                <a className="btn btn--primary" href={`${staff}/login`}>
                  {t('staffLogin')}
                </a>
              </div>
            ) : (
              <p>{t('unavailable')}</p>
            )}
          </section>
        </div>
        <Link href="/">{t('back')}</Link>
      </main>
      <Footer brand={brand} />
    </div>
  );
}
