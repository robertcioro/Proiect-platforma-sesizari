import { brandingStyle } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getInstitution } from '../../../../../lib/api.server';
import { productName } from '../../../../../lib/config';

type Props = {
  params: Promise<{ slug: string; token: string }>;
  searchParams: Promise<{ eroare?: string }>;
};

const ERRORS = ['expired', 'closed', 'invalid'] as const;

// Linkul din email e personal: nu se indexează și nu se trimite mai departe ca „referrer”.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('appointments');
  return {
    title: `${t('confirmTitle')} – ${await productName()}`,
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

/**
 * Pagina deschisă din butonul „Confirmă programarea” din email. Confirmarea se face abia la
 * apăsarea butonului (POST): programele care verifică linkurile din emailuri nu confirmă în locul
 * cetățeanului. Formularul merge și fără JavaScript.
 */
export default async function ConfirmAppointmentPage({ params, searchParams }: Props) {
  const { slug, token } = await params;
  const { eroare } = await searchParams;
  const institution = await getInstitution(slug);
  if (!institution || !institution.features.appointments) notFound();
  const t = await getTranslations('appointments');
  const error = ERRORS.find((e) => e === eroare);

  if (error) {
    return (
      <main id="continut" className="page stack" style={brandingStyle(institution.branding)}>
        <h1>{t(`${error}Title`)}</h1>
        <p className="lead">{t(`${error}Text`)}</p>
        <Link
          href={`/${slug}/programari`}
          className="ui-button ui-button--primary ui-button--large ui-button--block"
        >
          {t('newAppointment')}
        </Link>
      </main>
    );
  }

  return (
    <main id="continut" className="page stack" style={brandingStyle(institution.branding)}>
      <h1>{t('confirmTitle')}</h1>
      <p className="muted">{institution.name}</p>
      <p className="lead">{t('confirmText')}</p>
      <form method="post" action={`/${slug}/programari/confirma/${token}/trimite`}>
        <button
          type="submit"
          className="ui-button ui-button--primary ui-button--large ui-button--block"
        >
          {t('confirmButton')}
        </button>
      </form>
    </main>
  );
}
