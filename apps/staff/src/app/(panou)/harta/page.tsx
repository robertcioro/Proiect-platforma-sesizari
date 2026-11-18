import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getMapItems, getMe, getReportsMap, type ReportFilter } from '../../../lib/api.server';
import { ReportsMap } from './ReportsMap';

type SearchParams = Promise<{
  filtru?: string;
  q?: string;
  confirmate?: string;
  rezolvate?: string;
}>;

const FILTERS: Record<string, ReportFilter> = { nou: 'new', depasit: 'overdue', mie: 'mine' };

/** Adresa hărții cu filtrele date (formular și linkuri GET, fără date personale). */
function href(p: { filtru?: string; q?: string; confirmate?: boolean; rezolvate?: boolean }) {
  const q = new URLSearchParams();
  if (p.filtru) q.set('filtru', p.filtru);
  if (p.confirmate) q.set('confirmate', '1');
  if (p.rezolvate) q.set('rezolvate', '1');
  if (p.q) q.set('q', p.q);
  const s = q.toString();
  return s ? `/harta?${s}` : '/harta';
}

/** Sesizările pe hartă: aceleași filtre ca lista; un clic pe punct duce la sesizare. */
export default async function ReportsMapPage({ searchParams }: { searchParams: SearchParams }) {
  const me = await getMe();
  if (me?.role === 'field_worker') redirect('/teren');
  if (me?.role === 'super_admin') redirect('/platforma');
  const sp = await searchParams;
  const filtru = sp.filtru && sp.filtru in FILTERS ? sp.filtru : undefined;
  const q = sp.q?.trim().slice(0, 100) || undefined;
  const confirmate = sp.confirmate === '1';
  const rezolvate = sp.rezolvate === '1';
  const t = await getTranslations('reportsMap');
  const tr = await getTranslations('reports');
  const result = await getReportsMap(filtru ? FILTERS[filtru]! : 'all', q, {
    confirmedOnly: confirmate,
    resolved: rezolvate,
  });
  const data = result.ok ? result.data : { truncated: false, points: [] };
  // Harta orașului (dacă e pornită): avariile, lucrările etc. de acum, ca straturi.
  const tc = await getTranslations('cityMap');
  const city = me?.institution.features.cityMap ? await getMapItems('current') : null;
  const cityItems = city?.ok ? city.data.filter((i) => i.status !== 'done') : [];
  const current = { filtru, q, confirmate, rezolvate };
  const filters = [
    { key: undefined, label: tr('filterAll') },
    { key: 'nou', label: tr('filterNew') },
    { key: 'depasit', label: tr('filterOverdue') },
    { key: 'mie', label: tr('filterMine') },
  ];

  return (
    <div className="stack reports-map-page">
      <header className="page-header">
        <h1>{t('title')}</h1>
        <nav className="view-switch" aria-label={tr('viewLabel')}>
          <Link href="/" className="view-switch__item">
            {tr('viewList')}
          </Link>
          <span className="view-switch__item" aria-current="page">
            {tr('viewMap')}
          </span>
          <Link href="/coloane" className="view-switch__item">
            {tr('viewColumns')}
          </Link>
          {me?.institution.features.cityMap && (
            <Link href="/harta/puncte" className="view-switch__item">
              {tc('manageLink')}
            </Link>
          )}
        </nav>
        <form className="search" role="search" action="/harta" method="get">
          {filtru && <input type="hidden" name="filtru" value={filtru} />}
          {confirmate && <input type="hidden" name="confirmate" value="1" />}
          {rezolvate && <input type="hidden" name="rezolvate" value="1" />}
          <label htmlFor="cautare" className="ui-visually-hidden">
            {tr('searchLabel')}
          </label>
          <input
            id="cautare"
            name="q"
            type="search"
            defaultValue={q}
            placeholder={tr('searchPlaceholder')}
            className="ui-field__input search__input"
          />
          <button type="submit" className="ui-button ui-button--secondary">
            {tr('searchButton')}
          </button>
        </form>
      </header>
      <p className="muted">{t('intro')}</p>

      <nav aria-label={tr('filtersLabel')} className="chips">
        {filters.map((f) => (
          <Link
            key={f.label}
            href={href({ ...current, filtru: f.key })}
            className="chip"
            aria-current={filtru === f.key ? 'page' : undefined}
          >
            {f.label}
          </Link>
        ))}
        <Link
          href={href({ ...current, rezolvate: !rezolvate })}
          className="chip"
          aria-current={rezolvate ? 'page' : undefined}
        >
          {t('filterResolved')}
        </Link>
        <Link
          href={href({ ...current, confirmate: !confirmate })}
          className="chip"
          aria-current={confirmate ? 'page' : undefined}
        >
          {tr('filterHideUnconfirmed')}
        </Link>
        {q && (
          <Link href={href({ ...current, q: undefined })} className="chip chip--clear">
            {tr('clearSearch')}
          </Link>
        )}
      </nav>

      <p role="status">{t('count', { count: data.points.length })}</p>
      {data.truncated && <p className="muted small">{t('truncated')}</p>}
      <ReportsMap
        cityItems={cityItems}
        points={data.points}
        center={me?.institution.map ?? { lat: 45.9432, lng: 24.9668, zoom: 7 }}
      />
    </div>
  );
}
