import { Alert, StatusBadge } from '@sesizo/ui';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import {
  getDepartments,
  getMe,
  getStaff,
  getTemplates,
  type ReportDetail,
} from '../../lib/api.server';
import { daysUntil, formatDateTime, reportTitle, statusTone } from '../../lib/format';
import { DetailMap } from './DetailMap';
import { DuplicatesBox } from './DuplicatesBox';
import { MapVisibility } from './MapVisibility';
import { ReportActions } from './ReportActions';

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
  const th = await getTranslations('history');
  const ti = await getTranslations('intake');
  const photo = r.attachments.find((a) => a.kind === 'citizen');
  const title = reportTitle(r.description, r.category.name, r.title);
  const [departments, staff, templates, me] = await Promise.all([
    getDepartments(),
    getStaff(),
    getTemplates(),
    getMe(),
  ]);
  const features = me?.institution.features;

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

      {r.unconfirmed && <Alert tone="info">{t('unconfirmedNote')}</Alert>}
      {r.mergedInto && (
        <p className="merged-note">
          {t('mergedInto')} <Link href={`/?id=${r.mergedInto.id}`}>{r.mergedInto.code}</Link>
        </p>
      )}
      {r.possibleDuplicates.length > 0 && (
        <DuplicatesBox
          key={`duplicate-${r.id}-${r.status}`}
          reportId={r.id}
          status={r.status}
          items={r.possibleDuplicates}
        />
      )}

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

      {/* Ce a scris cetățeanul: lângă poză, ca operatorul să verifice totul dintr-o privire. */}
      <p className="detail__description">
        {r.description ?? <span className="muted">{t('noDescription')}</span>}
      </p>

      {/* „Ce faci acum”: primul lucru după titlu, ca operatorul să nu caute butoanele.
          key: la schimbarea statusului, butoanele pornesc din nou, în starea potrivită. */}
      <ReportActions
        key={`actions-${r.id}-${r.status}`}
        reportId={r.id}
        status={r.status}
        title={r.title}
        suggestedDepartmentId={r.suggestedDepartmentId}
        currentDepartmentId={r.department?.id ?? null}
        currentAssigneeId={r.assignee?.id ?? null}
        departments={departments.ok ? departments.data : []}
        staff={staff.ok ? staff.data : []}
        templates={templates.ok ? templates.data : []}
        canRedirect={features?.redirect !== false}
      />

      <dl className="detail__facts">
        <dt>{t('address')}</dt>
        <dd>{r.address ?? <span className="muted">—</span>}</dd>
        {r.department && (
          <>
            <dt>{t('department')}</dt>
            <dd>{r.department.name}</dd>
          </>
        )}
        {r.assignee && (
          <>
            <dt>{t('assignee')}</dt>
            <dd>{r.assignee.name}</dd>
          </>
        )}
        {r.redirectedTo && (
          <>
            <dt>{t('redirectedTo')}</dt>
            <dd>{r.redirectedTo}</dd>
          </>
        )}
        <dt>{t('received')}</dt>
        <dd>
          {formatDateTime(r.createdAt)}
          {r.channel !== 'online' && (
            <span className="muted detail__privacy">
              {ti(`received_${r.channel}`)}
              {r.createdBy && ti('receivedBy', { name: r.createdBy.name })}{' '}
              <Link href={`/dovada/${r.id}`}>{ti('receiptLink')}</Link>
            </span>
          )}
        </dd>
        {r.registration && (
          <>
            <dt>{t('registration')}</dt>
            <dd>{r.registration}</dd>
          </>
        )}
        {/* Două termene: cel intern (al categoriei) și cel legal, pe care îl vede și cetățeanul. */}
        <dt>{t('due')}</dt>
        <dd className={r.isOverdue ? 'due--overdue' : undefined}>
          {formatDateTime(r.dueAt)}
          <span className="muted detail__privacy">
            {t('dueHint', { category: r.category.name })}
          </span>
        </dd>
        <dt>{t('legalDue')}</dt>
        <dd>
          {r.legalDueAt ? (
            formatDateTime(r.legalDueAt)
          ) : (
            <span className="muted">{t('legalDueNotStarted')}</span>
          )}
          <span className="muted detail__privacy">{t('legalDueHint')}</span>
        </dd>
        {r.citizenFeedback && (
          <>
            <dt>{t('feedback')}</dt>
            <dd className={r.citizenFeedback === 'unsatisfied' ? 'due--overdue' : undefined}>
              {r.citizenFeedback === 'satisfied'
                ? t('feedbackSatisfied')
                : t('feedbackUnsatisfied')}
            </dd>
          </>
        )}
        {r.supporters > 0 && (
          <>
            <dt>{t('supportersTitle')}</dt>
            <dd>{t('supporters', { count: r.supporters })}</dd>
          </>
        )}
        {features?.publicMap !== false && (
          <>
            <dt>{t('publicMap')}</dt>
            <dd>
              <MapVisibility
                key={`map-${r.id}-${r.isPublic}`}
                reportId={r.id}
                isPublic={r.isPublic}
                canBePublic={r.canBePublic}
              />
            </dd>
          </>
        )}
        <dt>{t('contact')}</dt>
        <dd>
          {r.reporterEmail || r.reporterPhone || r.reporterName ? (
            <>
              {r.reporterName && <span className="detail__name">{r.reporterName}</span>}
              {r.reporterPhone && (
                <a href={`tel:${r.reporterPhone}`} className="detail__phone">
                  {r.reporterPhone}
                </a>
              )}
              {r.reporterEmail && <a href={`mailto:${r.reporterEmail}`}>{r.reporterEmail}</a>}
              {r.unconfirmed && <span className="muted"> {t('emailUnconfirmed')}</span>}
              <span className="muted detail__privacy">{t('contactPrivacy')}</span>
            </>
          ) : (
            <span className="muted">{t('noContact')}</span>
          )}
        </dd>
      </dl>

      {/* Pozele trimise de cetățean după sesizare („Adaugă un detaliu”), după prima. */}
      {r.attachments.filter((a) => a.kind === 'citizen').length > 1 && (
        <section className="stack" aria-labelledby="poze-cetatean">
          <h3 id="poze-cetatean" className="actions__title">
            {t('citizenPhotos')}
          </h3>
          <ul className="team-photos">
            {r.attachments
              .filter((a) => a.kind === 'citizen' && a.id !== photo?.id)
              .map((a) => (
                <li key={a.id}>
                  <a
                    href={`/api/reports/${r.id}/attachments/${a.id}`}
                    target="_blank"
                    rel="noopener"
                  >
                    <img
                      src={`/api/reports/${r.id}/attachments/${a.id}`}
                      alt={t('citizenPhotoAdded')}
                      className="team-photo"
                    />
                  </a>
                </li>
              ))}
          </ul>
        </section>
      )}

      {r.attachments.some((a) => a.kind !== 'citizen') && (
        <section className="stack" aria-labelledby="poze-echipa">
          <h3 id="poze-echipa" className="actions__title">
            {t('teamPhotos')}
          </h3>
          <ul className="team-photos">
            {r.attachments
              .filter((a) => a.kind !== 'citizen')
              .map((a) => (
                <li key={a.id}>
                  <figure>
                    <img
                      src={`/api/reports/${r.id}/attachments/${a.id}`}
                      alt={a.kind === 'before' ? t('before') : t('after')}
                      className="team-photo"
                    />
                    <figcaption>{a.kind === 'before' ? t('before') : t('after')}</figcaption>
                  </figure>
                </li>
              ))}
          </ul>
        </section>
      )}

      {r.notes.length > 0 && (
        <section className="stack" aria-labelledby="notite">
          <h3 id="notite" className="actions__title">
            {t('notes')}
          </h3>
          <ul className="history__list">
            {r.notes.map((n, i) => (
              <li key={i} className="history__item">
                <p className="history__line">
                  <strong>{n.author ?? t('citizenNote')}</strong>
                  <span className="muted"> · {formatDateTime(n.createdAt)}</span>
                </p>
                <p className="history__note">{n.text}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="history" aria-labelledby="istoric-titlu">
        <h3 id="istoric-titlu" className="actions__title">
          {th('heading')}
        </h3>
        <ol className="history__list">
          {r.history.map((h, i) => (
            <li key={i} className="history__item">
              <p className="history__line">
                <strong>{h.fromStatus === null ? th('created') : ts(h.toStatus)}</strong>
                <span className="muted">
                  {' · '}
                  {h.actorName ?? th('citizen')} · {formatDateTime(h.createdAt)}
                </span>
              </p>
              {h.publicNote && (
                <p className="history__note history__note--public">
                  <span className="history__note-label">{th('publicNote')}:</span> {h.publicNote}
                </p>
              )}
              {h.note && (
                <p className="history__note">
                  <span className="history__note-label">{th('internalNote')}:</span> {h.note}
                </p>
              )}
            </li>
          ))}
        </ol>
      </section>

      <Link href={closeHref} className="ui-button ui-button--secondary">
        {t('close')}
      </Link>
    </aside>
  );
}
