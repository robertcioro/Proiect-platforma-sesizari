import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { publicBaseUrl } from '../../../../lib/config';
import { NewDraft } from './Wizard';

/** „Adaugă un client”, pasul 1: clientul apare „în pregătire”. */
export default async function NewImplementationPage() {
  const t = await getTranslations('onboarding');
  return (
    <>
      <div className="page-head">
        <Link href="/platforma/institutii" className="back-link-text">
          ← {t('backToPlatform')}
        </Link>
        <h1>{t('title')}</h1>
      </div>
      <NewDraft publicUrl={await publicBaseUrl()} />
    </>
  );
}
