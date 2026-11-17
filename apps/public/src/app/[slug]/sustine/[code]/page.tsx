import { Alert, brandingStyle, Card } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getInstitution, getPublicReport } from '../../../../lib/api.server';
import { productName } from '../../../../lib/config';
import { SupportFlow } from './SupportFlow';

type Props = { params: Promise<{ slug: string; code: string }> };

const dateFmt = new Intl.DateTimeFormat('ro-RO', {
  timeZone: 'Europe/Bucharest',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, code } = await params;
  const institution = await getInstitution(slug);
  const t = await getTranslations('supportPage');
  if (!institution) return {};
  // Previzualizarea linkului distribuit (WhatsApp, Facebook): doar titlul public al sesizării.
  const report = await getPublicReport(slug, decodeURIComponent(code)).catch(() => null);
  return {
    title: `${t('title')} – ${institution.name} – ${await productName()}`,
    robots: { index: false, follow: false },
    ...(report
      ? {
          openGraph: {
            title: `${t('title')}: ${report.title}`,
            description: t('ogDescription', { institution: institution.name }),
            type: 'website',
          },
        }
      : {}),
  };
}

/** „Mă afectează și pe mine”: susținerea unei sesizări văzute pe harta publică. */
export default async function SupportPage({ params }: Props) {
  const { slug, code } = await params;
  const institution = await getInstitution(slug);
  // Harta publică oprită de proprietarul platformei: pagina nu există.
  if (!institution || !institution.features.publicMap || !institution.features.supporters) {
    notFound();
  }
  const report = await getPublicReport(slug, decodeURIComponent(code));
  const t = await getTranslations('supportPage');
  const tm = await getTranslations('publicMap');
  const mapHref = `/${slug}/harta`;

  return (
    <main
      id="continut"
      className="page form-page stack"
      style={brandingStyle(institution.branding)}
    >
      <header className="form-header">
        <Link href={mapHref} className="back-link" aria-label={t('back')}>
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

      {!report ? (
        <>
          <Alert tone="error">{t('notFound')}</Alert>
          <Link href={mapHref} className="ui-button ui-button--secondary ui-button--block">
            {t('back')}
          </Link>
        </>
      ) : (
        <>
          <Card className="stack">
            <p className="support-summary__title">{report.title}</p>
            <p className="muted">
              {t('number', { code: report.code })} · {report.category.name} ·{' '}
              {tm(report.state === 'open' ? 'stateOpen' : 'stateResolved')} ·{' '}
              {tm('reportedOn', { date: dateFmt.format(new Date(report.createdAt)) })}
            </p>
            {report.supporters > 0 && (
              <p className="muted">{tm('supporters', { count: report.supporters })}</p>
            )}
          </Card>
          {report.state === 'open' ? (
            <SupportFlow slug={slug} code={report.code} title={report.title} backHref={mapHref} />
          ) : (
            <Alert>{t('alreadyResolved')}</Alert>
          )}
        </>
      )}
    </main>
  );
}
