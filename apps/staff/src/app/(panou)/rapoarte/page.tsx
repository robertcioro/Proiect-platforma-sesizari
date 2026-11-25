import { Alert, Card } from '@sesizo/ui';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getDashboard, getMe } from '../../../lib/api.server';
import { TrendChart } from './TrendChart';
import { ZonesMap } from './ZonesMap';

type SearchParams = Promise<{ de_la?: string; pana_la?: string }>;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const nf = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 });

/** Data de azi în România (AAAA-LL-ZZ). */
function todayInRomania() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest' }).format(new Date());
}
const shift = (day: string, days: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** Perioada din adresă, doar dacă e validă (1–366 zile); altfel cea implicită (30 de zile). */
function parsePeriod(sp: { de_la?: string; pana_la?: string }) {
  const from = sp.de_la && DATE.test(sp.de_la) ? sp.de_la : undefined;
  const to = sp.pana_la && DATE.test(sp.pana_la) ? sp.pana_la : undefined;
  if (!from && !to) return { period: {}, invalid: false };
  const end = to ?? todayInRomania();
  const start = from ?? shift(end, -29);
  const days = (Date.parse(end) - Date.parse(start)) / DAY_MS + 1;
  if (Number.isNaN(days) || days < 1 || days > 366) return { period: {}, invalid: true };
  return { period: { from: start, to: end }, invalid: false };
}

export default async function DashboardPage({ searchParams }: { searchParams: SearchParams }) {
  const me = await getMe();
  if (me?.role !== 'admin') redirect('/');
  const t = await getTranslations('dashboard');
  const { period, invalid } = parsePeriod(await searchParams);
  const result = await getDashboard(period);
  if (!result.ok) redirect('/');
  const d = result.data;
  const { totals } = d;

  const today = todayInRomania();
  const presets = [
    { label: t('last7'), from: shift(today, -6), to: today },
    { label: t('last30'), from: shift(today, -29), to: today },
    { label: t('last90'), from: shift(today, -89), to: today },
    { label: t('thisYear'), from: `${today.slice(0, 4)}-01-01`, to: today },
  ];
  const pct = (v: number | null) => (v === null ? '—' : `${nf.format(v)}%`);
  const csvHref = `/api/admin/reports.csv?from=${d.period.from}&to=${d.period.to}`;
  // Ultimele 12 luni pentru raportul lunar (implicit luna trecută).
  const monthFmt = new Intl.DateTimeFormat('ro-RO', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const nowMonth = todayInRomaniaMonth();
  const months = Array.from({ length: 12 }, (_, i) => {
    const d0 = new Date(Date.UTC(nowMonth.y, nowMonth.m - 1 - i, 1));
    const value = `${d0.getUTCFullYear()}-${String(d0.getUTCMonth() + 1).padStart(2, '0')}`;
    return { value, label: monthFmt.format(d0) };
  });

  const periodKpis = [
    { label: t('kpiReceived'), value: String(totals.received) },
    {
      label: t('kpiResolved'),
      value: String(totals.resolved),
      hint: t('kpiResolutionRate', { rate: pct(totals.resolutionRate) }),
    },
    { label: t('kpiOnTime'), value: pct(totals.onTimeRate), hint: t('kpiOnTimeHint') },
    {
      label: t('kpiAvg'),
      value:
        totals.avgResolutionDays === null ? '—' : t('days', { days: totals.avgResolutionDays }),
    },
  ];
  const nowKpis = [
    { label: t('kpiOpenNow'), value: String(totals.openNow) },
    { label: t('kpiOverdueNow'), value: String(totals.overdueNow), alert: totals.overdueNow > 0 },
    { label: t('kpiRejected'), value: String(totals.rejectedOrRedirected) },
    {
      label: t('kpiFeedback'),
      value:
        totals.satisfied + totals.unsatisfied === 0
          ? '—'
          : `${Math.round((totals.satisfied / (totals.satisfied + totals.unsatisfied)) * 100)}%`,
      hint: t('kpiFeedbackCounts', {
        satisfied: totals.satisfied,
        unsatisfied: totals.unsatisfied,
      }),
    },
  ];

  const maxCat = Math.max(1, ...d.byCategory.map((c) => c.received));
  const maxDep = Math.max(1, ...d.byDepartment.map((c) => c.assigned));
  const maxChannel = Math.max(1, ...d.byChannel.map((c) => c.received));
  const avg = (v: number | null) => (v === null ? '—' : t('days', { days: v }));
  const periodLabel = t('periodLabel', {
    from: new Date(`${d.period.from}T12:00:00Z`).toLocaleDateString('ro-RO', { timeZone: 'UTC' }),
    to: new Date(`${d.period.to}T12:00:00Z`).toLocaleDateString('ro-RO', { timeZone: 'UTC' }),
  });

  return (
    <div className="stack dashboard">
      <header className="dashboard__header">
        <div>
          <h1>{t('title')}</h1>
          <p className="muted">{periodLabel}</p>
        </div>
        <div className="dashboard__exports">
          {/* Raportul lunar pentru primar (PDF). Formular GET: doar luna, nicio dată personală. */}
          <form method="get" action="/api/admin/reports/monthly.pdf" className="monthly-form">
            <label htmlFor="luna-raport" className="ui-visually-hidden">
              {t('monthlyMonth')}
            </label>
            <select
              id="luna-raport"
              name="month"
              className="ui-field__input"
              defaultValue={months[1]!.value}
            >
              {months.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
            <button type="submit" className="ui-button ui-button--primary">
              {t('monthlyPdf')}
            </button>
          </form>
          <a href={csvHref} download className="ui-button ui-button--secondary">
            {t('exportCsv')}
          </a>
        </div>
      </header>

      {invalid && <Alert tone="error">{t('invalidPeriod')}</Alert>}

      {/* Filtrele funcționează și fără JavaScript (formular GET). */}
      <div className="dashboard__filters">
        <nav aria-label={t('presetsLabel')} className="chips chips--bare">
          {presets.map((p) => (
            <Link
              key={p.label}
              href={`/rapoarte?de_la=${p.from}&pana_la=${p.to}`}
              className="chip"
              aria-current={p.from === d.period.from && p.to === d.period.to ? 'page' : undefined}
            >
              {p.label}
            </Link>
          ))}
        </nav>
        <form className="audit-filters" method="get" action="/rapoarte" aria-label={t('filters')}>
          <div className="ui-field">
            <label htmlFor="dash-de-la" className="ui-field__label">
              {t('from')}
            </label>
            <input
              id="dash-de-la"
              type="date"
              name="de_la"
              defaultValue={d.period.from}
              max={today}
              className="ui-field__input"
            />
          </div>
          <div className="ui-field">
            <label htmlFor="dash-pana-la" className="ui-field__label">
              {t('to')}
            </label>
            <input
              id="dash-pana-la"
              type="date"
              name="pana_la"
              defaultValue={d.period.to}
              max={today}
              className="ui-field__input"
            />
          </div>
          <div className="admin-form__actions">
            <button type="submit" className="ui-button ui-button--primary">
              {t('apply')}
            </button>
          </div>
        </form>
      </div>

      <section aria-labelledby="kpi-period" className="stack-sm">
        <h2 id="kpi-period" className="section-title">
          {t('inPeriod')}
        </h2>
        <div className="kpis">
          {periodKpis.map((k) => (
            <Kpi key={k.label} {...k} />
          ))}
        </div>
      </section>
      <section aria-labelledby="kpi-now" className="stack-sm">
        <h2 id="kpi-now" className="section-title">
          {t('rightNow')}
        </h2>
        <div className="kpis">
          {nowKpis.map((k) => (
            <Kpi key={k.label} {...k} />
          ))}
        </div>
      </section>

      <Card className="stack chart-card">
        <h2 className="section-title">{t('benchTitle')}</h2>
        <p className="muted">{t('benchIntro')}</p>
        {d.benchmark.metrics.every((m) => m.platform === null) ? (
          <p>{t('benchTooFew', { n: d.benchmark.minInstitutions })}</p>
        ) : (
          <ul className="bench">
            {d.benchmark.metrics.map((m) => (
              <li key={m.metric} className="bench__row">
                <span className="bench__name">{t(`bench.${m.metric}`)}</span>
                <span className="bench__value">{benchValue(m.metric, m.value, t)}</span>
                <span className="bench__platform muted small">
                  {m.platform
                    ? t('benchMedian', { value: benchValue(m.metric, m.platform.p50, t) })
                    : t('benchNoData')}
                </span>
                {m.position && (
                  <span className={`bench__pos bench__pos--${m.position}`}>
                    <span aria-hidden="true">
                      {m.position === 'top' || m.position === 'aboveMedian' ? '▲' : '▼'}
                    </span>
                    {t(`benchPos.${m.position}`)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="stack chart-card">
        <h2 className="section-title">{t('complaintsTitle')}</h2>
        <p className="muted">{t('complaintsIntro')}</p>
        {d.complaints.length === 0 ? (
          <p>{t('complaintsNone')}</p>
        ) : (
          <ul className="complaints">
            {d.complaints.map((c) => (
              <li key={c.id} className="complaints__item">
                <p className="complaints__text">
                  {c.comment ? (
                    `„${c.comment}”`
                  ) : (
                    <span className="muted">{t('complaintsNoComment')}</span>
                  )}
                </p>
                <p className="muted small">
                  <Link href={`/?id=${c.id}`}>{c.code}</Link> · {c.category} ·{' '}
                  {new Date(c.at).toLocaleDateString('ro-RO', { timeZone: 'Europe/Bucharest' })}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="stack chart-card">
        <h2 className="section-title">{t('trendTitle')}</h2>
        <TrendChart data={d.daily} />
      </Card>

      <Card className="stack chart-card">
        <div>
          <h2 className="section-title">{t('zonesTitle')}</h2>
          <p className="muted">{t('zonesHint')}</p>
        </div>
        <ZonesMap cells={d.heatmap} center={d.map ?? { lat: 45.9432, lng: 24.9668, zoom: 7 }} />
      </Card>

      <div className="dashboard__tables">
        <Card className="stack chart-card">
          <h2 className="section-title">{t('byCategory')}</h2>
          <div className="table-scroll" tabIndex={0} role="region" aria-label={t('byCategory')}>
            <table className="reports-table">
              <caption className="ui-visually-hidden">{t('byCategory')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('colCategory')}</th>
                  <th scope="col">{t('received')}</th>
                  <th scope="col" className="num">
                    {t('resolved')}
                  </th>
                  <th scope="col" className="num">
                    {t('colAvg')}
                  </th>
                  <th scope="col" className="num">
                    {t('colOverdueNow')}
                  </th>
                  <th scope="col" className="num">
                    {t('colSatisfaction')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {d.byCategory.map((c) => (
                  <tr key={c.name}>
                    <th scope="row">{c.name}</th>
                    <td>
                      <Bar value={c.received} max={maxCat} />
                    </td>
                    <td className="num">{c.resolved}</td>
                    <td className="num">{avg(c.avgResolutionDays)}</td>
                    <td className={c.overdueNow > 0 ? 'num due--overdue' : 'num'}>
                      {c.overdueNow}
                    </td>
                    <td className="num">
                      {c.satisfied + c.unsatisfied === 0
                        ? '—'
                        : `${Math.round((c.satisfied / (c.satisfied + c.unsatisfied)) * 100)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="stack chart-card">
          <h2 className="section-title">{t('byDepartment')}</h2>
          {d.byDepartment.length === 0 ? (
            <p className="muted">{t('noDepartments')}</p>
          ) : (
            <div className="table-scroll" tabIndex={0} role="region" aria-label={t('byDepartment')}>
              <table className="reports-table">
                <caption className="ui-visually-hidden">{t('byDepartment')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('colDepartment')}</th>
                    <th scope="col">{t('received')}</th>
                    <th scope="col" className="num">
                      {t('resolved')}
                    </th>
                    <th scope="col" className="num">
                      {t('colOpenNow')}
                    </th>
                    <th scope="col" className="num">
                      {t('colOverdueNow')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {d.byDepartment.map((c) => (
                    <tr key={c.name}>
                      <th scope="row">{c.name}</th>
                      <td>
                        <Bar value={c.assigned} max={maxDep} />
                      </td>
                      <td className="num">{c.resolved}</td>
                      <td className="num">{c.openNow}</td>
                      <td className={c.overdueNow > 0 ? 'num due--overdue' : 'num'}>
                        {c.overdueNow}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted small">{t('departmentNote')}</p>
        </Card>

        {/* Pe ce cale au venit: portal sau primite de funcționar (telefon, ghișeu, hârtie, email). */}
        <Card className="stack chart-card">
          <h2 className="section-title">{t('byChannel')}</h2>
          <div className="table-scroll" tabIndex={0} role="region" aria-label={t('byChannel')}>
            <table className="reports-table">
              <caption className="ui-visually-hidden">{t('byChannel')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('colChannel')}</th>
                  <th scope="col">{t('received')}</th>
                </tr>
              </thead>
              <tbody>
                {d.byChannel.map((c) => (
                  <tr key={c.channel}>
                    <th scope="row">{t(`channel_${c.channel}`)}</th>
                    <td>
                      <Bar value={c.received} max={maxChannel} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">{t('channelNote')}</p>
        </Card>
      </div>
    </div>
  );
}

function Kpi({
  label,
  value,
  hint,
  alert,
}: {
  label: string;
  value: string;
  hint?: string;
  alert?: boolean;
}) {
  return (
    <div className={alert ? 'kpi kpi--alert' : 'kpi'}>
      <p className="kpi__label">{label}</p>
      {/* „—” (încă fără date) mic și gri, nu o bară groasă cât o cifră. */}
      <p className={value === '—' ? 'kpi__value kpi__value--muted' : 'kpi__value'}>{value}</p>
      {hint && <p className="kpi__hint">{hint}</p>}
    </div>
  );
}

/** Bară orizontală (o singură culoare) + numărul, scris lângă ea. */
function Bar({ value, max }: { value: number; max: number }) {
  return (
    <span className="bar">
      <span className="bar__track" aria-hidden="true">
        {value > 0 && <span className="bar__fill" style={{ width: `${(value / max) * 100}%` }} />}
      </span>
      <span className="bar__value">{value}</span>
    </span>
  );
}

/** Valoarea unui indicator de comparație, ca text („3,2 zile”, „84%”). */
function benchValue(
  metric: 'avgDays' | 'onTimeRate' | 'satisfactionRate',
  v: number | null,
  t: Awaited<ReturnType<typeof getTranslations>>,
) {
  if (v === null) return '—';
  const n = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 }).format(v);
  return metric === 'avgDays' ? t('days', { days: n }) : `${n}%`;
}

/** Luna curentă în România. */
function todayInRomaniaMonth() {
  const [y, m] = new Date()
    .toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })
    .split('-')
    .map(Number) as [number, number];
  return { y, m };
}
