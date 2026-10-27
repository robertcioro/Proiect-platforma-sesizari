import { brandingStyle } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getInstitution } from '../../../lib/api.server';
import { productName } from '../../../lib/config';
import { MyReportsForm } from './MyReportsForm';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('myReports');
  return { title: `${t('title')} – ${await productName()}` };
}

export default async function MyReportsRequestPage({ params }: Props) {
  const { slug } = await params;
  const institution = await getInstitution(slug);
  if (!institution || !institution.features.myReports) notFound();
  const t = await getTranslations('myReports');
  const ti = await getTranslations('tracking');

  return (
    <main id="continut" className="page stack" style={brandingStyle(institution.branding)}>
      <header className="form-header">
        <Link href={`/${slug}`} className="back-link" aria-label={ti('back')}>
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="24"
            height="24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </Link>
        <div>
          <h1>{t('title')}</h1>
          <p className="muted">{institution.name}</p>
        </div>
      </header>
      <p className="lead">{t('intro')}</p>
      <MyReportsForm slug={slug} />
      <p className="muted">
        {t('haveCodeText')} <Link href={`/${slug}/am-un-cod`}>{t('haveCodeLink')}</Link>
      </p>
    </main>
  );
}
