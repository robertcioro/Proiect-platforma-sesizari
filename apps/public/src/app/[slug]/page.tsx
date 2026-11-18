import { brandingStyle, Card, CategoryIcon } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getCityMap, getInstitution, getPublicStats } from '../../lib/api.server';
import { productName } from '../../lib/config';
import { CountUp } from './CountUp';
import { RememberInstitution } from './RememberInstitution';

type Props = { params: Promise<{ slug: string }> };

const dateFmt = new Intl.DateTimeFormat('ro-RO', {
  timeZone: 'Europe/Bucharest',
  day: 'numeric',
  month: 'long',
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const institution = await getInstitution((await params).slug);
  return institution ? { title: `${institution.name} – ${await productName()}` } : {};
}

export default async function InstitutionPage({ params }: Props) {
  const { slug } = await params;
  const institution = await getInstitution(slug);
  if (!institution) notFound();
  const t = await getTranslations('institution');
  const stats = await getPublicStats(slug);
  const tc = await getTranslations('cityMap');
  // „Acum în oraș”: avariile și anunțurile în desfășurare (primele), apoi lucrările; cel mult 5.
  const ORDER = ['outage', 'announcement', 'works', 'event', 'investment', 'place'];
  const now = institution.features.cityMap
    ? (await getCityMap(slug))
        .filter((i) => i.status === 'active')
        .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
        .slice(0, 5)
    : [];
  // Culorile categoriilor, după poziția lor în lista primăriei (ca în formular).
  const catIndex = new Map(institution.categories.map((c, i) => [c.name, i]));

  return (
    // Culorile primăriei (dacă le are) suprascriu culorile implicite.
    <main id="continut" className="page stack" style={brandingStyle(institution.branding)}>
      <RememberInstitution slug={institution.slug} name={institution.name} />
      <div className="topbar">
        <div className="brand-chip">
          <span className="brand-chip__mark">
            {institution.branding.logo ? (
              <img
                src={`/api/public/institutions/${institution.slug}/logo?v=${institution.branding.logo.version}`}
                alt={t('logoAlt', { name: institution.name })}
                width={institution.branding.logo.width}
                height={institution.branding.logo.height}
                className="institution-logo"
              />
            ) : (
              <ShieldIcon />
            )}
          </span>
          <span className="brand-chip__text">
            <span className="brand-chip__name">{institution.name}</span>
            <span className="brand-chip__product">{await productName()}</span>
          </span>
        </div>
        <Link href="/" className="pill-link">
          {t('changeInstitution')}
        </Link>
      </div>

      {/* Cardul principal, în culoarea primăriei: ce poate face cetățeanul. */}
      <section className="hero" aria-labelledby="titlu-primarie">
        <h1 id="titlu-primarie">{t('heading', { name: institution.name })}</h1>
        <p className="hero__lead">{t('intro')}</p>
        <Link href={`/${institution.slug}/sesizare-noua`} className="hero__action">
          <PlusIcon />
          {t('report')}
        </Link>
      </section>

      <nav className="quick-tiles" aria-label={t('quickLinks')}>
        {(institution.features.publicMap || institution.features.cityMap) && (
          <Link href={`/${institution.slug}/harta`} className="quick-tile">
            <span className="quick-tile__icon quick-tile__icon--map" aria-hidden="true">
              <MapIcon />
            </span>
            {t('mapLink')}
          </Link>
        )}
        {institution.features.myReports && (
          <Link href={`/${institution.slug}/sesizarile-mele`} className="quick-tile">
            <span className="quick-tile__icon quick-tile__icon--code" aria-hidden="true">
              <ListIcon />
            </span>
            {t('myReports')}
          </Link>
        )}
        {institution.features.appointments && (
          <Link href={`/${institution.slug}/programari`} className="quick-tile">
            <span className="quick-tile__icon quick-tile__icon--calendar" aria-hidden="true">
              <CalendarIcon />
            </span>
            {t('appointments')}
          </Link>
        )}
      </nav>

      {now.length > 0 && (
        <section className="ui-card stack city-now" aria-labelledby="acum-titlu">
          <h2 id="acum-titlu">{tc('nowHeading')}</h2>
          <ul className="city-now__list">
            {now.map((i) => (
              <li key={i.id}>
                <span className={`map-legend__pin ui-pin ui-pin--${i.kind}`} aria-hidden="true" />
                <span>
                  <Link
                    href={`/${institution.slug}/harta/punct/${i.id}`}
                    className="map-list__title"
                  >
                    {i.title}
                  </Link>
                  <span className="muted small city-now__meta">
                    {tc(`kind_${i.kind}`)}
                    {i.utility && <> · {tc(`utility_${i.utility}`)}</>}
                    {i.address && <> · {i.address}</>}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <Link href={`/${institution.slug}/harta`} className="map-list__link">
            {tc('nowSeeMap')}
          </Link>
        </section>
      )}

      {stats && (
        <section className="ui-card stack" aria-labelledby="cifre-titlu">
          <h2 id="cifre-titlu">{t('statsHeading')}</h2>
          {/* Fără nicio activitate: o frază, nu un rând de zerouri care pare o eroare. */}
          {stats.last30Days.received === 0 && stats.last30Days.resolved === 0 ? (
            <p className="muted">{t('statsEmpty')}</p>
          ) : (
            <dl className="stats">
              <div className="stat">
                <dt>{t('statReceived')}</dt>
                <dd>
                  <CountUp value={stats.last30Days.received} />
                </dd>
              </div>
              <div className="stat stat--good">
                <dt>{t('statResolved')}</dt>
                <dd>
                  <CountUp value={stats.last30Days.resolved} />
                </dd>
              </div>
              <div className="stat">
                <dt>{t('statAvg')}</dt>
                <dd>
                  {stats.avgResolutionDays === null
                    ? '—'
                    : t('days', { days: stats.avgResolutionDays })}
                </dd>
              </div>
            </dl>
          )}
          {stats.last30Days.received > 0 && (
            <div className="stats-ratio">
              <span className="stats-ratio__track" aria-hidden="true">
                <span
                  className="stats-ratio__fill"
                  style={{
                    width: `${ratio(stats.last30Days.receivedResolved, stats.last30Days.received)}%`,
                  }}
                />
              </span>
              <p className="muted small">
                {t('statsRatio', {
                  percent: ratio(stats.last30Days.receivedResolved, stats.last30Days.received),
                })}
              </p>
            </div>
          )}
          <p className="muted small">{t('statsNote')}</p>
        </section>
      )}

      <section className="stack" aria-labelledby="pasi-titlu">
        <h2 id="pasi-titlu">{t('stepsHeading')}</h2>
        <ol className="step-tiles">
          <li className="step-tile">
            <span className="step-tile__icon step-tile__icon--1" aria-hidden="true">
              <CameraIcon />
            </span>
            {t('step1')}
          </li>
          <li className="step-tile">
            <span className="step-tile__icon step-tile__icon--2" aria-hidden="true">
              <PinIcon />
            </span>
            {t('step2')}
          </li>
          <li className="step-tile">
            <span className="step-tile__icon step-tile__icon--3" aria-hidden="true">
              <CheckIcon />
            </span>
            {t('step3')}
          </li>
        </ol>
      </section>

      {stats && stats.recentResolved.length > 0 && (
        <section className="stack" aria-labelledby="rezolvate-titlu">
          <h2 id="rezolvate-titlu">{t('recentHeading')}</h2>
          {/* Un șir de carduri care se derulează pe orizontală (cu degetul sau cu tastatura). */}
          <ul className="resolved-rail" tabIndex={0} aria-labelledby="rezolvate-titlu">
            {stats.recentResolved.map((r) => (
              <li key={r.code} className="resolved-card">
                <span className="resolved-card__top" aria-hidden="true">
                  <CategoryIcon name={r.category} index={catIndex.get(r.category) ?? 0} size={28} />
                </span>
                <span className="resolved-card__chip">{t('resolvedIn', { days: r.days })}</span>
                <span className="resolved-card__body">
                  <span className="map-list__title">{r.title}</span>
                  <span className="muted small">
                    {r.category} · {dateFmt.format(new Date(r.resolvedAt))}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          {institution.features.publicMap && (
            <Link href={`/${institution.slug}/harta`} className="map-list__link">
              {t('seeAllOnMap')}
            </Link>
          )}
        </section>
      )}

      <Card className="stack">
        <h2>{t('categoriesHeading')}</h2>
        <p className="muted small">{t('categoriesHint')}</p>
        {/* Fiecare tip deschide formularul cu tipul deja ales. */}
        <ul className="categories">
          {institution.categories.map((c, i) => (
            <li key={c.id}>
              <Link
                href={`/${institution.slug}/sesizare-noua?tip=${c.id}`}
                className="category-link"
              >
                <CategoryIcon name={c.name} index={i} size={20} />
                <span className="category-link__text">
                  <span className="category-name">{c.name}</span>
                  {c.examples && <span className="muted category-examples">{c.examples}</span>}
                </span>
                <ChevronIcon />
              </Link>
            </li>
          ))}
        </ul>
      </Card>

      <p className="muted">
        {t('noAccount')} {t('privacy')}
      </p>
    </main>
  );
}

const ratio = (part: number, total: number) => Math.min(100, Math.round((part / total) * 100));

const svgProps = {
  'aria-hidden': true,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2.2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

function ShieldIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 28 32" width="20" height="24">
      <path
        d="M14 1 L26 6 V15 C26 23 20.5 28.5 14 31 C7.5 28.5 2 23 2 15 V6 Z"
        fill="currentColor"
      />
    </svg>
  );
}
function CameraIcon() {
  return (
    <svg {...svgProps} width="22" height="22" strokeWidth={2}>
      <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}
function PinIcon() {
  return (
    <svg {...svgProps} width="22" height="22" strokeWidth={2}>
      <path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" />
      <circle cx="12" cy="10" r="2.5" />
    </svg>
  );
}
function PlusIcon() {
  return (
    <svg {...svgProps} width="20" height="20" strokeWidth={2.6}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
function MapIcon() {
  return (
    <svg {...svgProps} width="20" height="20">
      <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z" />
      <path d="M9 4v14M15 6v14" />
    </svg>
  );
}
function ListIcon() {
  return (
    <svg {...svgProps} width="20" height="20">
      <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
    </svg>
  );
}
function CalendarIcon() {
  return (
    <svg {...svgProps} width="20" height="20">
      <rect x="3.5" y="5" width="17" height="15" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </svg>
  );
}
function ChevronIcon() {
  return (
    <svg {...svgProps} width="18" height="18" className="category-link__chevron">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}
function CheckIcon() {
  return (
    <svg {...svgProps} width="16" height="16" strokeWidth={3}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}
