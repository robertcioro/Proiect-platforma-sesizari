import { StatusBadge } from '@sesizo/ui';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { ReportDetail } from '../../lib/api.server';
import { daysUntil, formatDateTime, reportTitle, statusTone } from '../../lib/format';
import { DetailMap } from './DetailMap';

export async function ReportDetailPanel({
  report: r,
  closeHref,
}: {
  report: ReportDetail;
  closeHref: string;
}) {
  const t = await getTranslations('detail');
  const tr = await getTranslations('reports');
  const ts = await getTranslations('statuses');
  const photo = r.attachments.find((a) => a.kind === 'citizen');
  const title = reportTitle(r.description, r.category.name);

  return (
    <aside className="detail" aria-label={t('label')}>
      <div className="detail__head">
        <div>
          <h2 className="detail__title">{title}</h2>
          <p className="muted detail__sub">
            {t('number', { code: r.code })} · {r.category.name}
          </p>
        </div>
        {r.isOverdue ? (
          <StatusBadge
            tone={statusTone(r.status)}
            label={tr('overdueBy', { days: Math.abs(daysUntil(r.dueAt)) })}
            overdue
          />
        ) : (
          <StatusBadge tone={statusTone(r.status)} label={ts(r.status)} />
        )}
      </div>

      <div className="detail__media">
        {photo ? (
          // Poza trece prin /api (același domeniu, cookie-ul de sesiune), nu e publică.
          <a href={`/api/reports/${r.id}/attachments/${photo.id}`} target="_blank" rel="noopener">
            <img
              src={`/api/reports/${r.id}/attachments/${photo.id}`}
              alt={t('photo')}
              className="detail__photo"
              width={photo.width}
              height={photo.height}
            />
          </a>
        ) : (
          <div className="detail__photo detail__photo--empty">
            <p>{t('noPhoto')}</p>
          </div>
        )}
        <DetailMap lat={r.location.lat} lng={r.location.lng} label={t('map')} />
      </div>

      <dl className="detail__facts">
        <dt>{t('description')}</dt>
        <dd>{r.description ?? <span className="muted">{t('noDescription')}</span>}</dd>
        <dt>{t('address')}</dt>
        <dd>{r.address ?? <span className="muted">—</span>}</dd>
        <dt>{t('coordinates')}</dt>
        <dd className="mono">
          {r.location.lat.toFixed(5)}, {r.location.lng.toFixed(5)}
        </dd>
        <dt>{t('received')}</dt>
        <dd>{formatDateTime(r.createdAt)}</dd>
        <dt>{t('due')}</dt>
        <dd className={r.isOverdue ? 'due--overdue' : undefined}>{formatDateTime(r.dueAt)}</dd>
        <dt>{t('contact')}</dt>
        <dd>
          {r.reporterEmail ? (
            <>
              <a href={`mailto:${r.reporterEmail}`}>{r.reporterEmail}</a>
              <span className="muted detail__privacy">{t('contactPrivacy')}</span>
            </>
          ) : (
            <span className="muted">{t('noContact')}</span>
          )}
        </dd>
      </dl>

      <p className="detail__soon muted">{t('actionsSoon')}</p>
      <Link href={closeHref} className="ui-button ui-button--secondary">
        {t('close')}
      </Link>
    </aside>
  );
}
