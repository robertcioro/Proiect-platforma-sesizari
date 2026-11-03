import { Card } from '@sesizo/ui';
import { getTranslations } from 'next-intl/server';
import { getDemoRequests, type DemoRequest } from '../../../../lib/api.server';
import { formatDateTime } from '../../../../lib/format';
import { MarkHandledButton } from './MarkHandledButton';

/** Cererile de demonstrație trimise din site-ul de prezentare (doar proprietarul platformei). */
export default async function DemoRequestsPage() {
  const t = await getTranslations('demoRequests');
  const result = await getDemoRequests();
  if (!result.ok) {
    return (
      <Card>
        <p>{t('unavailable')}</p>
      </Card>
    );
  }
  const open = result.data.filter((r) => !r.handledAt);
  const handled = result.data.filter((r) => r.handledAt);

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('title')}</h1>
        <p className="muted">{t('intro')}</p>
      </div>

      <h2>{t('open', { count: open.length })}</h2>
      {open.length === 0 ? (
        <Card>
          <p>{t('noneOpen')}</p>
        </Card>
      ) : (
        open.map((r) => (
          <Card key={r.id} className="stack demo-request">
            <RequestDetails r={r} t={t} />
            <MarkHandledButton id={r.id} />
          </Card>
        ))
      )}

      {handled.length > 0 && (
        <details className="demo-requests__handled">
          <summary>{t('handled', { count: handled.length })}</summary>
          <div className="stack">
            {handled.map((r) => (
              <Card key={r.id} className="stack demo-request">
                <RequestDetails r={r} t={t} />
                <p className="muted small">
                  {t('handledAt', { at: formatDateTime(r.handledAt!) })}
                </p>
              </Card>
            ))}
          </div>
        </details>
      )}
      <p className="muted small">{t('retention')}</p>
    </div>
  );
}

function RequestDetails({
  r,
  t,
}: {
  r: DemoRequest;
  t: Awaited<ReturnType<typeof getTranslations<'demoRequests'>>>;
}) {
  return (
    <>
      <div>
        <h3>{r.organization}</h3>
        <p className="demo-request__type">{t(`orgTypes.${r.orgType}`)}</p>
        <p className="muted small">{t('receivedAt', { at: formatDateTime(r.createdAt) })}</p>
      </div>
      <dl className="system-facts">
        <dt>{t('name')}</dt>
        <dd>{r.name}</dd>
        <dt>{t('email')}</dt>
        <dd>
          <a href={`mailto:${r.email}`}>{r.email}</a>
        </dd>
        <dt>{t('phone')}</dt>
        <dd>{r.phone ? <a href={`tel:${r.phone.replace(/[^\d+]/g, '')}`}>{r.phone}</a> : '–'}</dd>
      </dl>
      {r.message && <p className="demo-request__message">{r.message}</p>}
    </>
  );
}
