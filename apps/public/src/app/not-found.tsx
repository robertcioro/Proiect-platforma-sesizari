import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

export default async function NotFound() {
  const t = await getTranslations('notFound');
  return (
    <main id="continut" className="page stack">
      <h1>{t('heading')}</h1>
      <p className="lead">{t('text')}</p>
      <Link href="/" className="ui-button ui-button--primary ui-button--large ui-button--block">
        {t('back')}
      </Link>
    </main>
  );
}
