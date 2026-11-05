import { PageSkeleton } from '@sesizo/ui';
import { getTranslations } from 'next-intl/server';

/** Cât se încarcă pagina: forme gri care pulsează, în locul unui ecran gol. */
export default async function Loading() {
  const t = await getTranslations('app');
  return (
    <div className="page">
      <PageSkeleton label={t('loading')} />
    </div>
  );
}
