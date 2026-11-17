import { brandingStyle } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { confirmFromEmail, getInstitution } from '../../../../lib/api.server';
import { productName } from '../../../../lib/config';

type Props = { params: Promise<{ slug: string; token: string }> };

// Linkul din email e personal: nu se indexează și nu se trimite mai departe ca „referrer”.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('confirm');
  return {
    title: `${t('titleReport')} – ${await productName()}`,
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

/**
 * Pagina deschisă din butonul „Confirmă” din email: confirmarea se face la deschidere
 * (un singur clic pentru cetățean). Repetarea nu schimbă nimic.
 */
export default async function ConfirmPage({ params }: Props) {
  const { slug, token } = await params;
  const institution = await getInstitution(slug);
  if (!institution) notFound();
  const result = await confirmFromEmail(slug, token);
  const t = await getTranslations('confirm');

  if (!result.ok) {
    const key = result.reason;
    return (
      <main id="continut" className="page stack" style={brandingStyle(institution.branding)}>
        <h1>{t(`${key}Title`)}</h1>
        <p className="lead">{t(`${key}Text`)}</p>
        <Link
          href={`/${slug}/sesizare-noua`}
          className="ui-button ui-button--primary ui-button--large ui-button--block"
        >
          {t('newReport')}
        </Link>
      </main>
    );
  }

  // Autorul a apăsat „Mă afectează și pe mine” la propria sesizare: îi spunem clar.
  if (result.ownReport) {
    return (
      <main id="continut" className="page stack" style={brandingStyle(institution.branding)}>
        <h1>{t('ownTitle')}</h1>
        <p className="lead">{t('ownText', { code: result.code })}</p>
        <Link
          href={`/${slug}/urmarire/${result.trackingToken}`}
          className="ui-button ui-button--primary ui-button--large ui-button--block"
        >
          {t('track')}
        </Link>
      </main>
    );
  }

  const isReport = result.kind === 'report';
  return (
    <main
      id="continut"
      className="page stack confirmation"
      style={brandingStyle(institution.branding)}
    >
      <div className="confirmation__check" aria-hidden="true">
        <svg
          viewBox="0 0 24 24"
          width="40"
          height="40"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </div>
      <h1 className="confirmation__title">{t(isReport ? 'titleReport' : 'titleSupport')}</h1>
      <p className="confirmation__intro">
        {isReport
          ? t(result.registration ? 'textReport' : 'textReportPending', { code: result.code })
          : t('textSupport', { code: result.code })}
      </p>
      {result.registration && (
        <p className="confirmation__intro">
          <strong>{t('registration', { registration: result.registration })}</strong>
        </p>
      )}
      {result.alreadyConfirmed && <p className="muted">{t('already')}</p>}
      <Link
        href={`/${slug}/urmarire/${result.trackingToken}`}
        className="ui-button ui-button--primary ui-button--large ui-button--block"
      >
        {t('track')}
      </Link>
    </main>
  );
}
