import { Alert } from '@sesizo/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getIntakeCategories, getMe } from '../../../lib/api.server';
import { StaffReportForm } from './StaffReportForm';

// Fără centrul hărții setat de primărie: centrul României.
const FALLBACK_CENTER = { lat: 45.9432, lng: 24.9668, zoom: 7 };

/** Sesizare primită la telefon, la ghișeu, pe hârtie sau pe email, introdusă de funcționar. */
export default async function StaffNewReportPage() {
  const me = await getMe();
  if (!me) redirect('/login');
  if (me.role !== 'operator' && me.role !== 'admin') redirect('/');
  const t = await getTranslations('intake');
  const cats = await getIntakeCategories(me.institution.slug);

  return (
    <div className="stack intake">
      <h1>{t('title')}</h1>
      <p className="muted">{t('intro')}</p>
      {cats.ok && cats.data.categories.length > 0 ? (
        <StaffReportForm
          categories={cats.data.categories}
          mapCenter={me.institution.map ?? FALLBACK_CENTER}
        />
      ) : (
        <Alert tone="info">{t('noCategories')}</Alert>
      )}
    </div>
  );
}
