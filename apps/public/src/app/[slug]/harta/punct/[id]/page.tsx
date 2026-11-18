import { brandingStyle, Card } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getCityItem, getInstitution } from '../../../../../lib/api.server';
import { productName } from '../../../../../lib/config';
import { ItemMap } from './ItemMap';

type Props = { params: Promise<{ slug: string; id: string }> };

const when = (iso: string) =>
  new Intl.DateTimeFormat('ro-RO', {
    timeZone: 'Europe/Bucharest',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, id } = await params;
  const [institution, item] = await Promise.all([getInstitution(slug), getCityItem(slug, id)]);
  return institution && item
    ? {
        title: `${item.title} – ${institution.name} – ${await productName()}`,
        openGraph: { title: item.title, description: institution.name, type: 'website' },
      }
    : {};
}

/** Pagina unui punct de pe harta orașului (avarie, lucrare, anunț…), cu link de distribuit. */
export default async function CityItemPage({ params }: Props) {
  const { slug, id } = await params;
  const institution = await getInstitution(slug);
  if (!institution?.features.cityMap) notFound();
  const item = await getCityItem(slug, id);
  if (!item) notFound();
  const t = await getTranslations('cityMap');
  const period = item.endsAt
    ? t('period', { from: when(item.startsAt), to: when(item.endsAt) })
    : t('periodOpen', { from: when(item.startsAt) });

  return (
    <main id="continut" className="page stack" style={brandingStyle(institution.branding)}>
      <header className="form-header">
        <Link href={`/${slug}/harta`} className="back-link" aria-label={t('itemBack')}>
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
          <h1>{item.title}</h1>
          <p className="muted">
            {t(`kind_${item.kind}`)}
            {item.utility && <> · {t(`utility_${item.utility}`)}</>} · {institution.name}
          </p>
        </div>
      </header>
      {item.status === 'done' && <p className="muted">{t('doneNote')}</p>}
      <Card className="stack">
        <dl className="city-facts">
          <dt>{t('status')}</dt>
          <dd>{t(`status_${item.status}`)}</dd>
          <dt>{t('when')}</dt>
          <dd>{period}</dd>
          <dt>{t('where')}</dt>
          <dd>
            {item.address ?? t('noAddress')}
            {item.radiusMeters && <> · {t('area', { meters: item.radiusMeters })}</>}
          </dd>
        </dl>
        {item.description && <p className="city-description">{item.description}</p>}
      </Card>
      <ItemMap location={item.location} label={t('mapLabel')} />
    </main>
  );
}
