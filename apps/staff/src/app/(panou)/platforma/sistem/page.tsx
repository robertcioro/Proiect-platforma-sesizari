import { Card } from '@sesizo/ui';
import { getTranslations } from 'next-intl/server';
import { getPlatformSystem } from '../../../../lib/api.server';
import { formatDateTime } from '../../../../lib/format';

const nf = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 });

/** Mărimi lizibile: 950 KB, 12,4 MB, 1,2 GB. */
function size(bytes: number) {
  if (bytes < 1024 * 1024) return `${nf.format(bytes / 1024)} KB`;
  if (bytes < 1024 ** 3) return `${nf.format(bytes / 1024 ** 2)} MB`;
  return `${nf.format(bytes / 1024 ** 3)} GB`;
}

type Level = 'good' | 'warning' | 'critical';

/** Sănătatea tehnică a platformei (doar proprietarul ei). Starea are mereu și text, nu doar culoare. */
export default async function SystemPage() {
  const t = await getTranslations('system');
  const result = await getPlatformSystem();
  if (!result.ok) {
    return (
      <Card>
        <p>{t('unavailable')}</p>
      </Card>
    );
  }
  const s = result.data;
  const emailLevel: Level =
    s.emails.failed24h === 0
      ? 'good'
      : s.emails.failed24h > s.emails.sent24h / 10
        ? 'critical'
        : 'warning';
  const errorLevel: Level = s.errors24h === 0 ? 'good' : s.errors24h > 20 ? 'critical' : 'warning';
  const jobsAgeMin = s.lastJobs ? (Date.now() - Date.parse(s.lastJobs.at)) / 60_000 : null;
  const jobsLevel: Level = jobsAgeMin === null ? 'warning' : jobsAgeMin > 60 ? 'critical' : 'good';

  return (
    <div className="platform-dash">
      <div className="page-head">
        <h1>{t('title')}</h1>
        <p className="muted">{t('intro', { since: formatDateTime(s.startedAt) })}</p>
      </div>
      <div className="system-grid">
        <Card className="stack">
          <h2>{t('emails')}</h2>
          <Status level={emailLevel} label={t(`level.${emailLevel}`)} />
          <dl className="system-facts">
            <dt>{t('sent')}</dt>
            <dd>{nf.format(s.emails.sent24h)}</dd>
            <dt>{t('failed')}</dt>
            <dd>{nf.format(s.emails.failed24h)}</dd>
            <dt>{t('retrying')}</dt>
            <dd>{nf.format(s.emails.retrying)}</dd>
          </dl>
          <p className="muted small">{t('emailsHint')}</p>
        </Card>

        <Card className="stack">
          <h2>{t('errors')}</h2>
          <Status level={errorLevel} label={t(`level.${errorLevel}`)} />
          <p className="system-big">{nf.format(s.errors24h)}</p>
          <p className="muted small">{t('errorsHint')}</p>
          {s.recentErrors.length > 0 && (
            <ul className="system-errors">
              {s.recentErrors.map((e, i) => (
                <li key={`${e.at}-${i}`}>
                  <span className="mono">
                    {e.status} {e.method} {e.route}
                  </span>
                  <span className="muted small">{formatDateTime(e.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="stack">
          <h2>{t('jobs')}</h2>
          <Status level={jobsLevel} label={t(`level.${jobsLevel}`)} />
          <p>
            {s.lastJobs ? t('jobsLast', { at: formatDateTime(s.lastJobs.at) }) : t('jobsNever')}
          </p>
          {s.lastJobs && (
            <dl className="system-facts">
              <dt>{t('jobsInstitutions')}</dt>
              <dd>{String(s.lastJobs.summary.institutions ?? 0)}</dd>
              <dt>{t('jobsRetried')}</dt>
              <dd>{String(s.lastJobs.summary.retried ?? 0)}</dd>
              <dt>{t('jobsErrors')}</dt>
              <dd>{String(s.lastJobs.summary.errors ?? 0)}</dd>
            </dl>
          )}
        </Card>

        <Card className="stack">
          <h2>{t('storage')}</h2>
          <dl className="system-facts">
            <dt>{t('photos')}</dt>
            <dd>
              {t('photosValue', { count: s.storage.photos, size: size(s.storage.photoBytes) })}
            </dd>
            <dt>{t('database')}</dt>
            <dd>{size(s.storage.dbBytes)}</dd>
          </dl>
        </Card>

        <Card className="stack">
          <h2>{t('backup')}</h2>
          {s.backup ? (
            <>
              <Status level="good" label={t('level.good')} />
              <p>{t('backupLast', { at: formatDateTime(s.backup.lastOkAt) })}</p>
            </>
          ) : (
            <>
              <Status level="warning" label={t('backupMissingLabel')} />
              <p>{t('backupMissing')}</p>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}

function Status({ level, label }: { level: Level; label: string }) {
  return (
    <p className={`system-status system-status--${level}`}>
      <span aria-hidden="true">{level === 'good' ? '✓' : '!'}</span>
      {label}
    </p>
  );
}
