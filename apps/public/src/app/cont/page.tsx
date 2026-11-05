import { CategoryIcon, StatusBadge } from '@sesizo/ui';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import {
  getCitizenHistory,
  getCitizenMe,
  getCitizenProgress,
  type CitizenHistoryItem,
} from '../../lib/citizen.server';
import { productName } from '../../lib/config';
import { STATUS_TONE } from '../../lib/status';
import { EmptyState } from '../EmptyState';
import { AccountShell, accountMetadata } from './AccountShell';
import { LogoutButton } from './setari/SettingsForms';
import { StoryButton } from './StoryButton';

export async function generateMetadata() {
  return accountMetadata((await getTranslations('account.home'))('title'));
}

const date = (iso: string) =>
  new Intl.DateTimeFormat('ro-RO', {
    timeZone: 'Europe/Bucharest',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(iso));

/** „Contul meu”: nivelul și punctele, impactul, insignele și toate sesizările. */
export default async function AccountHomePage() {
  const [me, progress, history] = await Promise.all([
    getCitizenMe(),
    getCitizenProgress(),
    getCitizenHistory(),
  ]);
  if (!me || !progress || !history) redirect('/cont/intra');
  const t = await getTranslations('account.home');
  const tl = await getTranslations('account.levels');
  const tb = await getTranslations('account.badgeNames');
  const th = await getTranslations('account.badgeHints');
  const ts = await getTranslations('statuses');
  const { level, stats } = progress;
  const percent = Math.round(level.progress * 100);

  const item = (r: CitizenHistoryItem) => (
    <li key={`${r.institution.slug}-${r.code}`} className="map-list__item my-report">
      <CategoryIcon name={r.category} index={0} size={20} />
      <div className="my-report__body">
        <p className="map-list__title">{r.title ?? r.category}</p>
        <p className="muted small">
          {r.institution.name} · {r.code}
          {r.registration && <> · {r.registration}</>} · {date(r.createdAt)}
        </p>
        {r.role === 'supporter' && <p className="muted small">{t('supported')}</p>}
        <p className="my-report__status">
          <StatusBadge tone={STATUS_TONE[r.status]} label={ts(r.status)} />
          <span className={r.points > 0 ? 'points-chip' : 'points-chip points-chip--muted'}>
            {r.points > 0
              ? t('itemPoints', { points: r.points })
              : r.pending
                ? t('itemPending')
                : '0'}
          </span>
        </p>
        <Link
          href={`/${r.institution.slug}/urmarire/${r.trackingToken}`}
          className="map-list__link"
        >
          {t('open', { code: r.code })}
        </Link>
      </div>
    </li>
  );

  return (
    <AccountShell title={t('greeting', { name: me.name })}>
      <section className="ui-card stack level-card" aria-labelledby="nivel">
        <p className="level-card__emoji" aria-hidden="true">
          {level.emoji}
        </p>
        <div>
          <p className="muted small">{t('levelLabel', { number: level.number })}</p>
          <h2 id="nivel" className="level-card__name">
            {tl(level.key)}
          </h2>
          <p className="level-card__points">{t('points', { points: progress.points })}</p>
        </div>
        <div className="level-bar">
          <div
            className="level-bar__track"
            role="progressbar"
            aria-label={t('progressLabel')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <div className="level-bar__fill" style={{ width: `${percent}%` }} />
          </div>
          <p className="muted small">
            {level.next
              ? t('toNext', { count: level.next.min - progress.points, level: tl(level.next.key) })
              : t('maxLevel')}
          </p>
        </div>
        <StoryButton
          data={{
            product: await productName(),
            levelEmoji: level.emoji,
            levelName: tl(level.key),
            city: progress.topInstitution,
            points: progress.points,
            resolved: stats.resolved,
            supporters: stats.supporters,
            badges: progress.badges.filter((b) => b.earned).map((b) => b.emoji),
          }}
        />
      </section>

      <section className="stack" aria-labelledby="impact">
        <h2 id="impact">{t('impact')}</h2>
        <ul className="impact-grid">
          <li className="ui-card impact-tile">
            <strong>{stats.resolved}</strong> {t('statResolved', { count: stats.resolved })}
          </li>
          <li className="ui-card impact-tile">
            <strong>{stats.supporters}</strong> {t('statSupporters', { count: stats.supporters })}
          </li>
          <li className="ui-card impact-tile">
            <strong>{stats.institutions}</strong>{' '}
            {t('statInstitutions', { count: stats.institutions })}
          </li>
        </ul>
        {stats.since && (
          <p className="muted small">{t('statSince', { date: date(stats.since) })}</p>
        )}
      </section>

      <section className="stack" aria-labelledby="insigne">
        <h2 id="insigne">{t('badges')}</h2>
        <ul className="badge-grid">
          {progress.badges.map((b) => (
            <li key={b.key} className={b.earned ? 'badge' : 'badge badge--locked'}>
              <span className="badge__emoji" aria-hidden="true">
                {b.emoji}
              </span>
              <span className="badge__name">{tb(b.key)}</span>
              <span className="muted small">
                {th(b.key)}
                {!b.earned && <span className="ui-visually-hidden"> – {t('badgeLocked')}</span>}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="stack" aria-labelledby="istoric">
        <h2 id="istoric">{t('history')}</h2>
        {history.length === 0 ? (
          <EmptyState
            art="empty"
            headingLevel={3}
            title={t('historyEmptyTitle')}
            text={t('historyEmpty')}
          />
        ) : (
          <ul className="map-list" aria-labelledby="istoric">
            {history.map(item)}
          </ul>
        )}
        <Link href="/" className="ui-button ui-button--primary ui-button--large ui-button--block">
          {t('newReport')}
        </Link>
      </section>

      <details className="ui-card rules">
        <summary>{t('rulesTitle')}</summary>
        <ul>
          <li>{t('ruleValidated')}</li>
          <li>{t('ruleResolved')}</li>
          <li>{t('ruleFeedback')}</li>
          <li>{t('ruleSupported')}</li>
        </ul>
        <p className="muted small">{t('ruleFair')}</p>
      </details>

      <nav className="account-links" aria-label={t('settings')}>
        <Link href="/cont/setari">{t('settings')}</Link>
        <LogoutButton label={t('logout')} />
      </nav>
    </AccountShell>
  );
}
