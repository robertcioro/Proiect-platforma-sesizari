import { PageSkeleton } from '@sesizo/ui';
import { getTranslations } from 'next-intl/server';

/** Cât se încarcă o pagină din panou: forme gri care pulsează, în locul unui ecran gol. */
export default async function Loading() {
  const t = await getTranslations('app');
  return <PageSkeleton label={t('loading')} variant="list" />;
}
