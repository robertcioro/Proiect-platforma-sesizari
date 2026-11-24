import { brandingStyle } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getInstitution } from '../../../lib/api.server';
import { getCitizenMe } from '../../../lib/citizen.server';
import { productName } from '../../../lib/config';
import { ReportForm } from './ReportForm';

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ tip?: string | string[] }>;
};

// Dacă primăria nu are încă centrul hărții configurat: centrul României.
const FALLBACK_CENTER = { lat: 45.9432, lng: 24.9668, zoom: 7 };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const institution = await getInstitution((await params).slug);
  const t = await getTranslations('form');
  return institution
    ? { title: `${t('title')} – ${institution.name} – ${await productName()}` }
    : {};
}

export default async function NewReportPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const { tip } = await searchParams;
  const institution = await getInstitution(slug);
  if (!institution) notFound();
  const t = await getTranslations('form');
  const citizen = await getCitizenMe();

  return (
    <main
      id="continut"
      className="page form-page stack"
      style={brandingStyle(institution.branding)}
    >
      <header className="form-header">
        <Link href={`/${slug}`} className="back-link" aria-label={t('back')}>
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
      <ReportForm
        slug={slug}
        categories={institution.categories}
        mapCenter={institution.map ?? FALLBACK_CENTER}
        supporters={institution.features.supporters}
        accountEmail={citizen?.email ?? null}
        accountName={citizen?.name ?? null}
        initialCategoryId={typeof tip === 'string' ? tip : null}
      />
    </main>
  );
}
