import { Alert, brandingStyle } from '@sesizo/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getInstitution, getMyAppointment } from '../../../../lib/api.server';
import { productName } from '../../../../lib/config';
import { Reschedule } from './Reschedule';

type Props = {
  params: Promise<{ slug: string; token: string }>;
  searchParams: Promise<{ gata?: string; eroare?: string }>;
};

const DONE = {
  confirmata: 'justConfirmed',
  asteapta: 'justAwaiting',
  anulata: 'justCancelled',
  mutata: 'justMoved',
} as const;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('appointments');
  return {
    title: `${t('mineTitle')} – ${await productName()}`,
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

const whenFmt = new Intl.DateTimeFormat('ro-RO', {
  timeZone: 'Europe/Bucharest',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/** „Programarea mea”: din linkul „Mută sau anulează” primit pe email (fără cont). */
export default async function MyAppointmentPage({ params, searchParams }: Props) {
  const { slug, token } = await params;
  const { gata, eroare } = await searchParams;
  const institution = await getInstitution(slug);
  if (!institution || !institution.features.appointments) notFound();
  const t = await getTranslations('appointments');
  const result = await getMyAppointment(slug, token);

  if (!result.ok) {
    return (
      <main id="continut" className="page stack" style={brandingStyle(institution.branding)}>
        <h1>{t('invalidTitle')}</h1>
        <p className="lead">{t('invalidText')}</p>
        <Link
          href={`/${slug}/programari`}
          className="ui-button ui-button--primary ui-button--large ui-button--block"
        >
          {t('newAppointment')}
        </Link>
      </main>
    );
  }

  const a = result.appointment;
  const done = gata && gata in DONE ? DONE[gata as keyof typeof DONE] : null;
  return (
    <main id="continut" className="page stack" style={brandingStyle(institution.branding)}>
      <header>
        <h1>{t('mineTitle')}</h1>
        <p className="muted">{institution.name}</p>
      </header>
      {done && <Alert tone="info">{t(done)}</Alert>}
      {eroare && <Alert tone="error">{t('errorClosed')}</Alert>}

      <dl className="ui-card appointment-facts">
        <div>
          <dt>{t('service')}</dt>
          <dd>{a.service}</dd>
        </div>
        <div>
          <dt>{t('when')}</dt>
          <dd>{whenFmt.format(new Date(a.startsAt))}</dd>
        </div>
        <div>
          <dt>{t('where')}</dt>
          <dd>{a.location}</dd>
        </div>
        <div>
          <dt>{t('status')}</dt>
          <dd>{t(`status_${a.status}`)}</dd>
        </div>
        <div>
          <dt>{t('code')}</dt>
          <dd>{a.code}</dd>
        </div>
        {a.staffMessage && (
          <div>
            <dt>{t('staffMessage')}</dt>
            <dd>{a.staffMessage}</dd>
          </div>
        )}
        {a.contact && (
          <div>
            <dt>{t('contact')}</dt>
            <dd>{a.contact}</dd>
          </div>
        )}
      </dl>

      {a.bring.length > 0 && a.canChange && (
        <section className="stack" aria-labelledby="ce-aduci">
          <h2 id="ce-aduci">{t('bring')}</h2>
          <ul className="bring-list">
            {a.bring.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </section>
      )}

      {a.canChange && (
        <>
          <Reschedule slug={slug} token={token} serviceId={a.serviceId} />
          <details className="cancel-box">
            <summary className="ui-button ui-button--secondary ui-button--block">
              {t('cancel')}
            </summary>
            <form
              method="post"
              action={`/${slug}/programarea-mea/${token}/anuleaza`}
              className="stack"
            >
              <p>{t('cancelConfirm')}</p>
              <button type="submit" className="ui-button ui-button--danger ui-button--block">
                {t('cancelYes')}
              </button>
            </form>
          </details>
        </>
      )}
      {!a.canChange && (
        <Link
          href={`/${slug}/programari`}
          className="ui-button ui-button--primary ui-button--large ui-button--block"
        >
          {t('newAppointment')}
        </Link>
      )}
    </main>
  );
}
