import { brandingStyle, CategoryIcon, StatusBadge } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getInstitution, getMyReports, type MyReportItem } from '../../../../lib/api.server';
import { productName } from '../../../../lib/config';
import { STATUS_TONE } from '../../../../lib/status';
import { EmptyState } from '../../../EmptyState';

type Props = { params: Promise<{ slug: string; token: string }> };

// Linkul e personal (date ale cetățeanului): nu se indexează și nu se trimite ca „referrer”.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('myReports');
  return {
    title: `${t('title')} – ${await productName()}`,
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

const date = (iso: string) =>
  new Intl.DateTimeFormat('ro-RO', {
    timeZone: 'Europe/Bucharest',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(iso));

export default async function MyReportsPage({ params }: Props) {
  const { slug, token } = await params;
  const [institution, mine] = await Promise.all([getInstitution(slug), getMyReports(slug, token)]);
  if (!institution || !institution.features.myReports) notFound();
  const t = await getTranslations('myReports');
  const ts = await getTranslations('statuses');
  const ti = await getTranslations('tracking');

  // Categoriile au culori după poziția lor în lista primăriei (ca pe pagina primăriei).
  const catIndex = new Map(institution.categories.map((c, i) => [c.name, i]));

  const list = (items: MyReportItem[], label: string) => (
    <ul className="map-list" aria-label={label}>
      {items.map((r) => (
        <li key={r.code} className="map-list__item my-report">
          <CategoryIcon name={r.category} index={catIndex.get(r.category) ?? 0} size={20} />
          <div className="my-report__body">
            <p className="map-list__title">{r.title ?? r.category}</p>
            <p className="muted small">
              {r.code}
              {r.registration && <> · {r.registration}</>} · {date(r.createdAt)}
            </p>
            {r.address && <p className="muted small">{r.address}</p>}
            <p className="my-report__status">
              <StatusBadge tone={STATUS_TONE[r.status]} label={ts(r.status)} />
            </p>
            <Link href={`/${slug}/urmarire/${r.trackingToken}`} className="map-list__link">
              {t('open', { code: r.code })}
            </Link>
          </div>
        </li>
      ))}
    </ul>
  );

  return (
    <main id="continut" className="page stack" style={brandingStyle(institution.branding)}>
      <header className="form-header">
        <Link href={`/${slug}`} className="back-link" aria-label={ti('back')}>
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

      {!mine ? (
        <section className="ui-card stack">
          <h2>{t('expiredTitle')}</h2>
          <p>{t('expiredText')}</p>
          <Link
            href={`/${slug}/sesizarile-mele`}
            className="ui-button ui-button--primary ui-button--large ui-button--block"
          >
            {t('askAgain')}
          </Link>
        </section>
      ) : (
        <>
          <section className="stack" aria-labelledby="trimise">
            <h2 id="trimise">{t('reportedHeading', { count: mine.reported.length })}</h2>
            {mine.reported.length === 0 ? (
              <EmptyState
                art="empty"
                headingLevel={3}
                title={t('reportedEmptyTitle')}
                text={t('reportedEmpty')}
              />
            ) : (
              list(mine.reported, t('reportedHeading', { count: mine.reported.length }))
            )}
          </section>
          {mine.supported.length > 0 && (
            <section className="stack" aria-labelledby="sustinute">
              <h2 id="sustinute">{t('supportedHeading', { count: mine.supported.length })}</h2>
              {list(mine.supported, t('supportedHeading', { count: mine.supported.length }))}
            </section>
          )}
          <p className="muted small">{t('linkNote')}</p>
          <Link
            href={`/${slug}/sesizare-noua`}
            className="ui-button ui-button--primary ui-button--large ui-button--block"
          >
            {t('newReport')}
          </Link>
        </>
      )}
    </main>
  );
}
