import { Card } from '@sesizo/ui';
import { getTranslations } from 'next-intl/server';
import { getPlatformDashboard } from '../../../../lib/api.server';
import { Presentation } from './Presentation';

/** Modul prezentare: tabloul platformei pe tot ecranul (fără date personale). */
export default async function PresentationPage() {
  const result = await getPlatformDashboard('month');
  if (!result.ok) {
    const t = await getTranslations('platformDashboard');
    return (
      <Card>
        <p>{t('unavailable')}</p>
      </Card>
    );
  }
  return <Presentation data={result.data} />;
}
