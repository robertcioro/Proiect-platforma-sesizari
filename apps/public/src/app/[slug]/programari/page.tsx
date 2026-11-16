import { brandingStyle } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getAppointmentServices, getInstitution } from '../../../lib/api.server';
import { productName } from '../../../lib/config';
import { BookingFlow } from './BookingFlow';

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ serviciu?: string }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('appointments');
  return { title: `${t('title')} – ${await productName()}` };
}

/** Programare online la ghișeu (fără cont). */
export default async function AppointmentsPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const { serviciu } = await searchParams;
  const institution = await getInstitution(slug);
  if (!institution || !institution.features.appointments) notFound();
  const { services, retentionDays } = await getAppointmentServices(slug);
  const t = await getTranslations('appointments');

  return (
    <main id="continut" className="page stack" style={brandingStyle(institution.branding)}>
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
      <p className="lead">{t('intro')}</p>
      {services.length === 0 ? (
        <p className="muted">{t('noServices')}</p>
      ) : (
        <BookingFlow slug={slug} services={services} initialServiceId={serviciu} />
      )}
      <p className="muted small">
        {t('privacyNote', { days: retentionDays })}{' '}
        <Link href={`/${slug}/date-personale`}>{t('privacyLink')}</Link>
      </p>
    </main>
  );
}
