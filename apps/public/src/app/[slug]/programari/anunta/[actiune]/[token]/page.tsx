import { brandingStyle } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getInstitution } from '../../../../../../lib/api.server';
import { productName } from '../../../../../../lib/config';

type Props = {
  params: Promise<{ slug: string; actiune: string; token: string }>;
  searchParams: Promise<{ gata?: string; eroare?: string; serviciu?: string }>;
};

const ACTIONS = { confirma: 'Confirm', renunta: 'Leave' } as const;

// Linkul din email e personal: nu se indexează și nu se trimite mai departe ca „referrer”.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { actiune } = await params;
  const t = await getTranslations('appointments');
  return {
    title: `${t(actiune === 'renunta' ? 'waitlistLeaveTitle' : 'waitlistConfirmTitle')} – ${await productName()}`,
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

/**
 * Linkurile din emailul listei de așteptare: „Confirmă” și „Nu mai vreau”. Acțiunea se face abia la
 * apăsarea butonului (POST): programele care verifică linkurile din emailuri nu o fac în locul
 * cetățeanului. Formularul merge și fără JavaScript.
 */
export default async function WaitlistLinkPage({ params, searchParams }: Props) {
  const { slug, actiune, token } = await params;
  const { gata, eroare, serviciu } = await searchParams;
  if (!(actiune in ACTIONS)) notFound();
  const action = ACTIONS[actiune as keyof typeof ACTIONS];
  const institution = await getInstitution(slug);
  if (!institution || !institution.features.appointments) notFound();
  const t = await getTranslations('appointments');
  const booking = `/${slug}/programari${serviciu && /^[0-9a-f-]{36}$/.test(serviciu) ? `?serviciu=${serviciu}` : ''}`;
  const toBooking = (
    <Link href={booking} className="ui-button ui-button--primary ui-button--large ui-button--block">
      {t('toBooking')}
    </Link>
  );

  if (eroare) {
    return (
      <main id="continut" className="page stack" style={brandingStyle(institution.branding)}>
        <h1>{t('waitlistInvalidTitle')}</h1>
        <p className="lead">{t('waitlistInvalidText')}</p>
        {toBooking}
      </main>
    );
  }

  if (gata) {
    return (
      <main id="continut" className="page stack" style={brandingStyle(institution.branding)}>
        <h1>{t(action === 'Confirm' ? 'waitlistConfirmedTitle' : 'waitlistLeftTitle')}</h1>
        <p className="muted">{institution.name}</p>
        <p className="lead">
          {action === 'Confirm'
            ? t('waitlistConfirmedText', { service: gata === '1' ? '' : gata })
            : t('waitlistLeftText')}
        </p>
        {toBooking}
      </main>
    );
  }

  return (
    <main id="continut" className="page stack" style={brandingStyle(institution.branding)}>
      <h1>{t(`waitlist${action}Title`)}</h1>
      <p className="muted">{institution.name}</p>
      <p className="lead">{t(`waitlist${action}Text`)}</p>
      <form method="post" action={`/${slug}/programari/anunta/${actiune}/${token}/trimite`}>
        <button
          type="submit"
          className="ui-button ui-button--primary ui-button--large ui-button--block"
        >
          {t(`waitlist${action}Button`)}
        </button>
      </form>
    </main>
  );
}
