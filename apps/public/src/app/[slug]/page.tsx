import { brandingStyle, Card } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getInstitution, getPublicStats } from '../../lib/api.server';
import { productName } from '../../lib/config';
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

  return (
    // Culorile primăriei (dacă le are) suprascriu culorile implicite.
    <main id="continut" className="page stack" style={brandingStyle(institution.branding)}>
      <RememberInstitution slug={institution.slug} name={institution.name} />
      <div className="topbar">
        <p className="product">{await productName()}</p>
        <Link href="/" className="change-link">
          {t('changeInstitution')}
        </Link>
      </div>

      <div className="institution-head">
        {institution.branding.logo && (
          <img
            src={`/api/public/institutions/${institution.slug}/logo?v=${institution.branding.logo.version}`}
            alt={t('logoAlt', { name: institution.name })}
            width={institution.branding.logo.width}
            height={institution.branding.logo.height}
            className="institution-logo"
          />
        )}
        <h1>{t('heading', { name: institution.name })}</h1>
      </div>
      <p className="lead">{t('intro')}</p>

      {stats && (
        <section className="stack" aria-labelledby="cifre-titlu">
          <h2 id="cifre-titlu">{t('statsHeading')}</h2>
          <dl className="stats">
            <div className="stat">
              <dt>{t('statReceived')}</dt>
              <dd>{stats.thisMonth.received}</dd>
            </div>
            <div className="stat">
              <dt>{t('statResolved')}</dt>
              <dd>{stats.thisMonth.resolved}</dd>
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
          <p className="muted small">{t('statsNote')}</p>
        </section>
      )}

      <Card className="stack">
        <h2>{t('stepsHeading')}</h2>
        <ol className="steps">
          <li>{t('step1')}</li>
          <li>{t('step2')}</li>
          <li>{t('step3')}</li>
        </ol>
      </Card>

      <Link
        href={`/${institution.slug}/sesizare-noua`}
        className="ui-button ui-button--primary ui-button--large ui-button--block"
      >
        {t('report')}
      </Link>
      <Link
        href={`/${institution.slug}/harta`}
        className="ui-button ui-button--secondary ui-button--large ui-button--block"
      >
        {t('mapLink')}
      </Link>
      <Link
        href={`/${institution.slug}/am-un-cod`}
        className="ui-button ui-button--secondary ui-button--large ui-button--block"
      >
        {t('haveCode')}
      </Link>

      {stats && stats.recentResolved.length > 0 && (
        <section className="stack" aria-labelledby="rezolvate-titlu">
          <h2 id="rezolvate-titlu">{t('recentHeading')}</h2>
          <ul className="map-list">
            {stats.recentResolved.map((r) => (
              <li key={r.code} className="map-list__item">
                <p className="map-list__title">{r.title}</p>
                <p className="muted">
                  {r.category} ·{' '}
                  {t('resolvedOn', {
                    date: dateFmt.format(new Date(r.resolvedAt)),
                    days: r.days,
                  })}
                </p>
              </li>
            ))}
          </ul>
          <Link href={`/${institution.slug}/harta`} className="map-list__link">
            {t('seeAllOnMap')}
          </Link>
        </section>
      )}

      <Card className="stack">
        <h2>{t('categoriesHeading')}</h2>
        <ul className="categories">
          {institution.categories.map((c) => (
            <li key={c.id}>
              <span className="category-name">{c.name}</span>
              {c.examples && <span className="muted"> – {c.examples}</span>}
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
