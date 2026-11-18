import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getMapItems, getMe } from '../../../../lib/api.server';
import { CityItemsAdmin } from './CityItemsAdmin';

type SearchParams = Promise<{ toate?: string }>;

/** Puncte pe hartă: avarii, anunțuri, lucrări, investiții, evenimente, obiective. */
export default async function CityItemsPage({ searchParams }: { searchParams: SearchParams }) {
  const me = await getMe();
  if (me?.role === 'field_worker') redirect('/teren');
  if (!me?.institution.features.cityMap) notFound();
  const all = (await searchParams).toate === '1';
  const result = await getMapItems(all ? 'all' : 'current');
  if (!result.ok) notFound();
  const t = await getTranslations('cityMap');
  const tr = await getTranslations('reports');

  return (
    <div className="stack">
      <header className="page-header">
        <h1>{t('manageTitle')}</h1>
        <nav className="view-switch" aria-label={tr('viewLabel')}>
          <Link href="/harta" className="view-switch__item">
            {tr('viewMap')}
          </Link>
          <span className="view-switch__item" aria-current="page">
            {t('manageLink')}
          </span>
        </nav>
      </header>
      <p className="muted">{t('manageIntro')}</p>
      <div className="chips">
        <Link className="chip" href="/harta/puncte" aria-current={!all ? 'page' : undefined}>
          {t('showCurrent')}
        </Link>
        <Link className="chip" href="/harta/puncte?toate=1" aria-current={all ? 'page' : undefined}>
          {t('showAll')}
        </Link>
      </div>
      <CityItemsAdmin
        items={result.data}
        center={me.institution.map ?? { lat: 45.9432, lng: 24.9668, zoom: 7 }}
      />
    </div>
  );
}
