import { brandingStyle } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getCityMap, getInstitution, getPublicMap, type MapFilters } from '../../../lib/api.server';
import { productName } from '../../../lib/config';
import { PublicMap } from './PublicMap';
import { SubscribeArea } from './SubscribeArea';

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ categorie?: string; stare?: string; zile?: string }>;
};

const FALLBACK_CENTER = { lat: 45.9432, lng: 24.9668, zoom: 7 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dateFmt = new Intl.DateTimeFormat('ro-RO', {
  timeZone: 'Europe/Bucharest',
  day: 'numeric',
  month: 'long',
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const institution = await getInstitution((await params).slug);
  const t = await getTranslations('publicMap');
  return institution
    ? { title: `${t('title')} – ${institution.name} – ${await productName()}` }
    : {};
}

export default async function PublicMapPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const institution = await getInstitution(slug);
  // Harta publică oprită de proprietarul platformei: pagina nu există.
  // Pagina există dacă e pornită harta sesizărilor sau harta orașului.
  if (!institution || !(institution.features.publicMap || institution.features.cityMap)) {
    notFound();
  }
  const t = await getTranslations('publicMap');
  const sp = await searchParams;

  // Filtrele din adresă (formular GET: merge și fără JavaScript); valorile greșite se ignoră.
  const filters: MapFilters = {
    categorie:
      sp.categorie &&
      UUID.test(sp.categorie) &&
      institution.categories.some((c) => c.id === sp.categorie)
        ? sp.categorie
        : undefined,
    stare: sp.stare === 'open' || sp.stare === 'resolved' ? sp.stare : 'all',
    zile: sp.zile === '30' ? 30 : sp.zile === '365' ? 365 : 90,
  };
  const reports = institution.features.publicMap ? await getPublicMap(slug, filters) : [];
  const cityItems = institution.features.cityMap ? await getCityMap(slug) : [];
  const items = reports.map((r) => ({
    code: r.code,
    title: r.title,
    category: r.category.name,
    state: r.state,
    lat: r.lat,
    lng: r.lng,
    date: dateFmt.format(new Date(r.createdAt)),
    supporters: r.supporters,
  }));
  const openCount = items.filter((i) => i.state === 'open').length;

  return (
    <main
      id="continut"
      className="page page--wide stack"
      style={brandingStyle(institution.branding)}
    >
      <header className="form-header">
        <Link href={`/${slug}`} className="back-link" aria-label={t('back')}>
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="24"
            height="24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </Link>
        <div>
          <h1>{t('title')}</h1>
          <p className="muted">{institution.name}</p>
        </div>
      </header>

      <p className="lead">{t('intro')}</p>

      <form
        className="map-filters"
        method="get"
        action={`/${slug}/harta`}
        aria-label={t('filters')}
      >
        <div className="ui-field">
          <label htmlFor="harta-categorie" className="ui-field__label">
            {t('category')}
          </label>
          <select
            id="harta-categorie"
            name="categorie"
            defaultValue={filters.categorie ?? ''}
            className="ui-field__input"
          >
            <option value="">{t('allCategories')}</option>
            {institution.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="ui-field">
          <label htmlFor="harta-stare" className="ui-field__label">
            {t('state')}
          </label>
          <select
            id="harta-stare"
            name="stare"
            defaultValue={filters.stare}
            className="ui-field__input"
          >
            <option value="all">{t('allStates')}</option>
            <option value="open">{t('stateOpen')}</option>
            <option value="resolved">{t('stateResolved')}</option>
          </select>
        </div>
        <div className="ui-field">
          <label htmlFor="harta-zile" className="ui-field__label">
            {t('period')}
          </label>
          <select
            id="harta-zile"
            name="zile"
            defaultValue={String(filters.zile)}
            className="ui-field__input"
          >
            <option value="30">{t('days30')}</option>
            <option value="90">{t('days90')}</option>
            <option value="365">{t('days365')}</option>
          </select>
        </div>
        <button type="submit" className="ui-button ui-button--primary">
          {t('apply')}
        </button>
      </form>

      <p role="status" className="map-count">
        {t('count', { count: items.length, open: openCount })}
      </p>

      <PublicMap
        slug={slug}
        items={items}
        center={institution.map ?? FALLBACK_CENTER}
        canSupport={institution.features.supporters}
        cityItems={cityItems}
      />
      {institution.features.cityMap && (
        <SubscribeArea slug={slug} center={institution.map ?? FALLBACK_CENTER} />
      )}

      <ul className="map-legend" aria-label={t('legend')}>
        <li>
          <span className="ui-pin ui-pin--open map-legend__pin" aria-hidden="true" />
          {t('stateOpen')}
        </li>
        <li>
          <span className="ui-pin ui-pin--resolved map-legend__pin" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="14" height="14">
              <path
                d="M5 12.5l4.5 4.5L19 7.5"
                fill="none"
                stroke="#fff"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          {t('stateResolved')}
        </li>
      </ul>

      {/* Aceleași sesizări, ca listă: pentru cititoarele de ecran și pentru cine nu folosește harta. */}
      <section className="stack" aria-labelledby="lista-titlu">
        <h2 id="lista-titlu">{t('listHeading')}</h2>
        {items.length === 0 ? (
          <p className="muted">{t('empty')}</p>
        ) : (
          <ul className="map-list">
            {items.map((r) => (
              <li key={r.code} className="map-list__item">
                <p className="map-list__title">{r.title}</p>
                <p className="muted">
                  {r.category} ·{' '}
                  <span className={`map-state map-state--${r.state}`}>
                    {t(r.state === 'open' ? 'stateOpen' : 'stateResolved')}
                  </span>{' '}
                  · {t('reportedOn', { date: r.date })}
                  {r.supporters > 0 && <> · {t('supporters', { count: r.supporters })}</>}
                </p>
                {r.state === 'open' && institution.features.supporters && (
                  <Link
                    href={`/${slug}/sustine/${r.code}`}
                    className="map-list__link"
                    aria-label={`${t('support')}: ${r.title}`}
                  >
                    {t('support')}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <Link
        href={`/${slug}/sesizare-noua`}
        className="ui-button ui-button--primary ui-button--large ui-button--block"
      >
        {t('newReport')}
      </Link>
    </main>
  );
}
