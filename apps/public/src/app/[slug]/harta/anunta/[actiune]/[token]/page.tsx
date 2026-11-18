import { brandingStyle } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getInstitution } from '../../../../../../lib/api.server';
import { productName } from '../../../../../../lib/config';

type Props = {
  params: Promise<{ slug: string; actiune: string; token: string }>;
  searchParams: Promise<{ gata?: string; eroare?: string }>;
};

const ACTIONS = { confirma: 'Confirm', renunta: 'Leave' } as const;

// Linkul din email e personal: nu se indexează și nu se trimite mai departe ca „referrer”.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { actiune } = await params;
  const t = await getTranslations('cityMap');
  return {
    title: `${t(actiune === 'renunta' ? 'leaveTitle' : 'confirmTitle')} – ${await productName()}`,
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

/**
 * Linkurile din emailurile „Anunță-mă”: „Confirmă” și „Nu mai vreau”. Acțiunea se face abia la
 * apăsarea butonului (POST), ca programele care verifică linkurile să nu o facă în locul omului.
 */
export default async function CitySubscriptionLinkPage({ params, searchParams }: Props) {
  const { slug, actiune, token } = await params;
  const { gata, eroare } = await searchParams;
  if (!(actiune in ACTIONS)) notFound();
  const action = ACTIONS[actiune as keyof typeof ACTIONS];
  const institution = await getInstitution(slug);
  if (!institution?.features.cityMap) notFound();
  const t = await getTranslations('cityMap');
  const back = (
    <Link
      href={`/${slug}/harta`}
      className="ui-button ui-button--primary ui-button--large ui-button--block"
    >
      {t('toMap')}
    </Link>
  );
  const style = brandingStyle(institution.branding);

  if (eroare || gata) {
    const key = eroare ? 'invalid' : action === 'Confirm' ? 'confirmed' : 'left';
    return (
      <main id="continut" className="page stack" style={style}>
        <h1>{t(`${key}Title`)}</h1>
        <p className="lead">{t(`${key}Text`)}</p>
        {back}
      </main>
    );
  }
  return (
    <main id="continut" className="page stack" style={style}>
      <h1>{t(action === 'Confirm' ? 'confirmTitle' : 'leaveTitle')}</h1>
      <p className="muted">{institution.name}</p>
      <p className="lead">{t(action === 'Confirm' ? 'confirmText' : 'leaveText')}</p>
      <form method="post" action={`/${slug}/harta/anunta/${actiune}/${token}/trimite`}>
        <button
          type="submit"
          className="ui-button ui-button--primary ui-button--large ui-button--block"
        >
          {t(action === 'Confirm' ? 'confirmButton' : 'leaveButton')}
        </button>
      </form>
    </main>
  );
}
