import { brandingStyle, Card } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getInstitution } from '../../lib/api.server';
import { productName } from '../../lib/config';
import { RememberInstitution } from './RememberInstitution';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const institution = await getInstitution((await params).slug);
  return institution ? { title: `${institution.name} – ${await productName()}` } : {};
}

export default async function InstitutionPage({ params }: Props) {
  const { slug } = await params;
  const institution = await getInstitution(slug);
  if (!institution) notFound();
  const t = await getTranslations('institution');

  return (
    // Culorile primăriei (dacă le are) suprascriu culorile implicite.
    <main id="continut" className="page stack" style={brandingStyle(institution.branding)}>
      <RememberInstitution slug={institution.slug} name={institution.name} />
      <div className="topbar">
        <p className="product">{await productName()}</p>
        <Link href="/" className="change-link">
          {t('changeInstitution')}
        </Link>
      </div>

      <h1>{t('heading', { name: institution.name })}</h1>
      <p className="lead">{t('intro')}</p>

      <Card className="stack">
        <h2>{t('stepsHeading')}</h2>
        <ol className="steps">
          <li>{t('step1')}</li>
          <li>{t('step2')}</li>
          <li>{t('step3')}</li>
        </ol>
      </Card>

      <Link
        href={`/${institution.slug}/sesizare-noua`}
        className="ui-button ui-button--primary ui-button--large ui-button--block"
      >
        {t('report')}
      </Link>
      <Link
        href={`/${institution.slug}/harta`}
        className="ui-button ui-button--secondary ui-button--large ui-button--block"
      >
        {t('mapLink')}
      </Link>
      <Link
        href={`/${institution.slug}/am-un-cod`}
        className="ui-button ui-button--secondary ui-button--large ui-button--block"
      >
        {t('haveCode')}
      </Link>

      <Card className="stack">
        <h2>{t('categoriesHeading')}</h2>
        <ul className="categories">
          {institution.categories.map((c) => (
            <li key={c.id}>
              <span className="category-name">{c.name}</span>
              {c.examples && <span className="muted"> – {c.examples}</span>}
            </li>
          ))}
        </ul>
      </Card>

      <p className="muted">
        {t('noAccount')} {t('privacy')}
      </p>
    </main>
  );
}
