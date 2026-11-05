import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { EmptyState } from './EmptyState';

export default async function NotFound() {
  const t = await getTranslations('notFound');
  return (
    <main id="continut" className="page stack">
      <EmptyState
        art="lost"
        headingLevel={1}
        title={t('heading')}
        text={t('text')}
        action={
          <Link href="/" className="ui-button ui-button--primary ui-button--large ui-button--block">
            {t('back')}
          </Link>
        }
      />
    </main>
  );
}
