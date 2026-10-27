import { Card } from '@sesizo/ui';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import {
  getMe,
  getPlatformDashboard,
  type DashboardPeriod,
  type Health,
  type PlatformDashboard,
} from '../../../lib/api.server';
import { TrendChart } from '../rapoarte/TrendChart';
import { InstitutionsMap } from './InstitutionsMap';
import { PulseFeed } from './PulseFeed';

const PERIODS: Record<string, DashboardPeriod> = { azi: 'today', luna: 'month', an: 'year' };
const nf = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 });

type T = Awaited<ReturnType<typeof getTranslations>>;

/** Schimbarea față de perioada anterioară, în procente (null = nu se poate calcula). */
function change(cur: number, prev: number): number | null {
  if (prev === 0) return null;
  return Math.round(((cur - prev) / prev) * 100);
}

export default async function PlatformDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ perioada?: string }>;
}) {
  const { perioada } = await searchParams;
  const key = perioada && perioada in PERIODS ? perioada : 'luna';
  const period = PERIODS[key]!;
  const t = await getTranslations('platformDashboard');
  const [result, me] = await Promise.all([getPlatformDashboard(period), getMe()]);
  if (!result.ok) {
    return (
      <Card>
        <p>{t('unavailable')}</p>
      </Card>
    );
  }
  const d = result.data;
  const tot = d.totals;
  const answers = tot.satisfied + tot.unsatisfied;
  const receivedChange = change(tot.received, tot.receivedPrev);
  const kpis = [
    {
      label: t(`kpiReceived.${period}`),
      value: nf.format(tot.received),
      hint:
        receivedChange === null
          ? t('noComparison')
          : t('vsPrevious', { change: receivedChange > 0 ? `+${receivedChange}` : receivedChange }),
    },
    {
      label: t('kpiResolved'),
      value: nf.format(tot.resolved),
      hint: tot.received
        ? t('resolvedShare', { share: Math.round((tot.resolved / tot.received) * 100) })
        : '—',
    },
    {
      label: t('kpiAvg'),
      value: tot.avgDays === null ? '—' : t('days', { days: nf.format(tot.avgDays) }),
      hint: t('kpiAvgHint'),
    },
    {
      label: t('kpiOverdue'),
      value: nf.format(tot.overdue),
      hint: t('kpiOverdueHint', { open: tot.open }),
      alert: tot.overdue > 0,
    },
    {
      label: t('kpiSatisfaction'),
      value: answers ? `${Math.round((tot.satisfied / answers) * 100)}%` : '—',
      hint: answers ? t('kpiSatisfactionHint', { answers }) : t('kpiSatisfactionNone'),
    },
    { label: t('kpiTotal'), value: nf.format(tot.total), hint: t('kpiTotalHint') },
  ];
  const maxRole = Math.max(1, ...d.roles.map((r) => r.active + r.pending));

  return (
    <div className="platform-dash">
      <header className="platform-dash__head">
        <div>
          <p className="muted">{t('hello', { name: me?.name.split(' ')[0] ?? '' })}</p>
          <h1>{t('title')}</h1>
        </div>
        <div className="platform-dash__tools">
          <nav aria-label={t('periodLabel')} className="chips">
            {Object.keys(PERIODS).map((p) => (
              <Link
                key={p}
                href={`/platforma?perioada=${p}`}
                className="chip"
                aria-current={p === key ? 'page' : undefined}
              >
                {t(`period.${p}`)}
              </Link>
            ))}
          </nav>
          <Link href="/platforma/prezentare" className="ui-button ui-button--secondary">
            {t('presentation')}
          </Link>
          <Link href="/platforma/implementare" className="ui-button ui-button--primary">
            + {t('implement')}
          </Link>
        </div>
      </header>

      <section aria-label={t('kpiLabel')} className="platform-dash__kpis">
        {kpis.map((k) => (
          <div key={k.label} className={k.alert ? 'kpi kpi--alert' : 'kpi'}>
            <div className="kpi__body">
              <p className="kpi__label">{k.label}</p>
              <p className="kpi__value">{k.value}</p>
              <p className="kpi__hint">{k.hint}</p>
            </div>
          </div>
        ))}
      </section>

      <div className="platform-dash__row">
        <Card className="stack platform-dash__wide">
          <h2>{t('trendTitle')}</h2>
          <TrendChart data={d.months} granularity="month" />
        </Card>
        <Card className="stack">
          <h2>{t('peopleTitle')}</h2>
          <p className="muted">{t('peopleTotal', { total: d.usersTotal })}</p>
          <ul className="role-bars">
            {d.roles.map((r) => (
              <li key={r.role}>
                <div className="role-bars__label">
                  <span>{t(`role.${r.role}`)}</span>
                  <strong>{r.active + r.pending}</strong>
                </div>
                <div className="role-bars__track" aria-hidden="true">
                  <div
                    className="role-bars__fill"
                    style={{ width: `${((r.active + r.pending) / maxRole) * 100}%` }}
                  />
                </div>
                {r.pending > 0 && (
                  <p className="muted small">{t('pendingInvites', { count: r.pending })}</p>
                )}
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="platform-dash__row">
        <Card className="stack platform-dash__wide">
          <h2>{t('mapTitle')}</h2>
          <InstitutionsMap items={d.institutions.filter((i) => i.state === 'active')} />
          <p className="muted small">{t('mapHint')}</p>
        </Card>
        <Card className="stack">
          <h2>{t('pulseTitle')}</h2>
          <PulseFeed initial={d.recent} />
        </Card>
      </div>

      <Card className="stack">
        <h2>{t('alertsTitle')}</h2>
        {d.alerts.length === 0 ? (
          <p className="muted">{t('alertsNone')}</p>
        ) : (
          <ul className="platform-alerts">
            {d.alerts.map((a, i) => (
              <li key={`${a.key}-${a.institutionId}-${i}`} className="platform-alerts__item">
                <span
                  className={`platform-alerts__icon platform-alerts__icon--${severity(a.key)}`}
                  aria-hidden="true"
                >
                  !
                </span>
                <span className="platform-alerts__text">
                  <strong>{a.institution}</strong>
                  <span>{alertText(a, t)}</span>
                </span>
                <Link
                  href={
                    a.key === 'draftStalled'
                      ? `/platforma/implementare/${a.institutionId}`
                      : '/platforma/institutii'
                  }
                >
                  {t(`alertAction.${a.key}`)}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="stack">
        <div className="platform-dash__table-head">
          <h2>{t('institutionsTitle')}</h2>
          <p className="chips">
            <span className="chip chip--static">
              {t('countActive', { n: d.institutionCounts.active })}
            </span>
            <span className="chip chip--static">
              {t('countDraft', { n: d.institutionCounts.draft })}
            </span>
            <span className="chip chip--static">
              {t('countSuspended', { n: d.institutionCounts.suspended })}
            </span>
          </p>
        </div>
        <div
          className="table-scroll"
          tabIndex={0}
          role="region"
          aria-label={t('institutionsTitle')}
        >
          <table className="reports-table admin-table">
            <caption className="ui-visually-hidden">{t('institutionsTitle')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('colInstitution')}</th>
                <th scope="col">{t('colHealth')}</th>
                <th scope="col" className="num">
                  {t('colUsers')}
                </th>
                <th scope="col" className="num">
                  {t(`colReceived.${period}`)}
                </th>
                <th scope="col" className="num">
                  {t('colResolved')}
                </th>
                <th scope="col" className="num">
                  {t('colAvg')}
                </th>
                <th scope="col">{t('colState')}</th>
              </tr>
            </thead>
            <tbody>
              {sortByHealth(d.institutions).map((i) => (
                <tr key={i.id}>
                  <td>
                    <strong>{i.name}</strong>
                  </td>
                  <td>
                    {i.state === 'draft' ? (
                      '—'
                    ) : (
                      <HealthBadge health={i.health} weekAgo={i.scoreWeekAgo} t={t} />
                    )}
                  </td>
                  <td className="num">{i.users}</td>
                  <td className="num">{i.received}</td>
                  <td className="num">{i.resolvedShare === null ? '—' : `${i.resolvedShare}%`}</td>
                  <td className="num">
                    {i.avgDays === null ? '—' : t('days', { days: nf.format(i.avgDays) })}
                  </td>
                  <td>
                    {i.state === 'draft' ? (
                      <Link href={`/platforma/implementare/${i.id}`}>
                        {t('stateDraft', { step: i.onboardingStep })}
                      </Link>
                    ) : (
                      t(`state.${i.state}`)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

/** Cele cu probleme sus: întâi instituțiile active, după scor crescător. */
function sortByHealth(list: PlatformDashboard['institutions']) {
  const rank = { active: 0, draft: 1, suspended: 2 } as const;
  return [...list].sort((a, b) => rank[a.state] - rank[b.state] || a.health.score - b.health.score);
}

function severity(key: PlatformDashboard['alerts'][number]['key']) {
  return key === 'noAdmin' || key === 'manyOverdue' ? 'critical' : 'warning';
}

function alertText(a: PlatformDashboard['alerts'][number], t: T) {
  if (a.key === 'inactive') {
    return a.value < 0 ? t('alert.inactiveNever') : t('alert.inactive', { days: a.value });
  }
  return t(`alert.${a.key}`, { n: a.value });
}

/**
 * Scorul de sănătate: cifra, nivelul în cuvinte (nu doar culoare) și, la deschidere, motivele.
 * Săgeata arată schimbarea față de acum o săptămână.
 */
function HealthBadge({ health, weekAgo, t }: { health: Health; weekAgo: number | null; t: T }) {
  const diff = weekAgo === null ? null : health.score - weekAgo;
  return (
    <details className="health">
      <summary>
        <span className={`health__score health__score--${health.level}`}>{health.score}</span>
        <span className="health__level">{t(`level.${health.level}`)}</span>
        {diff !== null && diff !== 0 && (
          <span
            className={
              diff > 0 ? 'health__trend health__trend--up' : 'health__trend health__trend--down'
            }
          >
            {diff > 0 ? `▲ ${diff}` : `▼ ${Math.abs(diff)}`}
            <span className="ui-visually-hidden"> {t('vsWeekAgo')}</span>
          </span>
        )}
      </summary>
      {health.reasons.length === 0 ? (
        <p className="small">{t('reasonsNone')}</p>
      ) : (
        <ul className="health__reasons">
          {health.reasons.map((r) => (
            <li key={r.key}>
              <span>{t(`reason.${r.key}`, r as unknown as Record<string, number>)}</span>
              <strong>−{r.lost}</strong>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
