import { Alert, Card } from '@sesizo/ui';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getAppointmentReport, getMe } from '../../../../lib/api.server';
import { addDays, localDay, shortDay } from '../format';

type SearchParams = Promise<{ de_la?: string; pana_la?: string }>;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const nf = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 });

/** Statisticile programărilor: pe zi și pe serviciu, neprezentări, cât se așteaptă o oră liberă. */
export default async function AppointmentStatsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const me = await getMe();
  if (!me?.institution.features.appointments) notFound();
  const sp = await searchParams;
  let from = sp.de_la && DATE.test(sp.de_la) ? sp.de_la : undefined;
  let to = sp.pana_la && DATE.test(sp.pana_la) ? sp.pana_la : undefined;
  // Perioadă greșită (invers sau peste 366 de zile): arătăm perioada implicită și un mesaj.
  const invalid = Boolean(from && to && (from > to || addDays(from, 366) <= to));
  if (invalid) from = to = undefined;
  const t = await getTranslations('appointmentStats');
  const result = await getAppointmentReport({ from, to });
  if (!result.ok) notFound();
  const r = result.data;

  const today = localDay(new Date());
  const presets = [
    { label: t('last7'), from: addDays(today, -6), to: today },
    { label: t('last30'), from: addDays(today, -29), to: today },
    { label: t('last90'), from: addDays(today, -89), to: today },
    { label: t('next14'), from: today, to: addDays(today, 13) },
  ];
  const pct = (v: number | null) => (v === null ? '—' : `${nf.format(v)}%`);
  const wait = (v: number | null) =>
    v === null ? t('noFreeSlot') : v < 1 ? t('waitToday') : t('waitDays', { days: nf.format(v) });
  const dateLabel = (d: string) =>
    new Date(`${d}T12:00:00Z`).toLocaleDateString('ro-RO', { timeZone: 'UTC' });

  return (
    <div className="stack dashboard">
      <header className="dashboard__header">
        <div>
          <h1>{t('title')}</h1>
          <p className="muted">{t('period', { from: dateLabel(r.from), to: dateLabel(r.to) })}</p>
        </div>
        <Link href="/programari" className="ui-button ui-button--secondary">
          {t('back')}
        </Link>
      </header>

      <div className="dashboard__filters">
        <nav aria-label={t('presetsLabel')} className="chips chips--bare">
          {presets.map((p) => (
            <Link
              key={p.label}
              className="chip"
              href={`/programari/statistici?de_la=${p.from}&pana_la=${p.to}`}
              aria-current={r.from === p.from && r.to === p.to ? 'page' : undefined}
            >
              {p.label}
            </Link>
          ))}
        </nav>
        {/* Formular GET: doar date calendaristice, nicio dată personală. */}
        <form className="audit-filters" method="get" action="/programari/statistici">
          <div className="ui-field">
            <label htmlFor="st-de-la" className="ui-field__label">
              {t('from')}
            </label>
            <input
              id="st-de-la"
              name="de_la"
              type="date"
              className="ui-field__input"
              defaultValue={r.from}
            />
          </div>
          <div className="ui-field">
            <label htmlFor="st-pana-la" className="ui-field__label">
              {t('to')}
            </label>
            <input
              id="st-pana-la"
              name="pana_la"
              type="date"
              className="ui-field__input"
              defaultValue={r.to}
            />
          </div>
          <div className="admin-form__actions">
            <button type="submit" className="ui-button ui-button--primary">
              {t('apply')}
            </button>
          </div>
        </form>
      </div>

      {invalid && <Alert tone="error">{t('invalidPeriod')}</Alert>}
      {r.scope === 'none' && <Alert tone="info">{t('noDepartment')}</Alert>}

      <>
        <section aria-labelledby="st-kpi" className="stack-sm">
          <h2 id="st-kpi" className="section-title">
            {t('kpiTitle')}
          </h2>
          <div className="kpis">
            <Kpi label={t('kpiTotal')} value={String(r.totals.total)} hint={t('kpiTotalHint')} />
            <Kpi
              label={t('kpiCompleted')}
              value={String(r.totals.completed)}
              hint={t('kpiUpcoming', { count: r.totals.upcoming })}
            />
            <Kpi
              label={t('kpiNoShow')}
              value={pct(r.totals.noShowRate)}
              hint={t('kpiNoShowHint', { count: r.totals.noShow })}
              alert={(r.totals.noShowRate ?? 0) >= 20}
            />
            <Kpi
              label={t('kpiCancelled')}
              value={String(r.totals.cancelledByCitizen + r.totals.cancelledByStaff)}
              hint={t('kpiCancelledHint', {
                citizen: r.totals.cancelledByCitizen,
                staff: r.totals.cancelledByStaff,
              })}
            />
            <Kpi label={t('kpiWait')} value={wait(r.avgWaitDays)} hint={t('kpiWaitHint')} />
          </div>
        </section>

        <Card className="stack chart-card">
          <h2 className="section-title">{t('byDay')}</h2>
          <DaysTable
            days={r.days}
            label={t('byDay')}
            colDay={t('colDay')}
            colCount={t('colCount')}
          />
        </Card>

        <Card className="stack chart-card">
          <h2 className="section-title">{t('byService')}</h2>
          {r.services.length === 0 ? (
            <p className="muted">{t('noServices')}</p>
          ) : (
            <div className="table-scroll" tabIndex={0} role="region" aria-label={t('byService')}>
              <table className="reports-table">
                <caption className="ui-visually-hidden">{t('byService')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('colService')}</th>
                    <th scope="col">{t('colTotal')}</th>
                    <th scope="col" className="num">
                      {t('colCompleted')}
                    </th>
                    <th scope="col" className="num">
                      {t('colNoShow')}
                    </th>
                    <th scope="col" className="num">
                      {t('colCancelled')}
                    </th>
                    <th scope="col" className="num">
                      {t('colFirstFree')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {r.services.map((s) => (
                    <tr key={s.id}>
                      <th scope="row">{s.name}</th>
                      <td>
                        <Bar value={s.total} max={Math.max(1, ...r.services.map((x) => x.total))} />
                      </td>
                      <td className="num">{s.completed}</td>
                      <td className="num">
                        {s.noShow} ({pct(s.noShowRate)})
                      </td>
                      <td className="num">{s.cancelledByCitizen + s.cancelledByStaff}</td>
                      <td className="num">{wait(s.waitDays)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted small">{t('footnote')}</p>
        </Card>
      </>
    </div>
  );
}

function DaysTable({
  days,
  label,
  colDay,
  colCount,
}: {
  days: Array<{ day: string; count: number }>;
  label: string;
  colDay: string;
  colCount: string;
}) {
  const max = Math.max(1, ...days.map((d) => d.count));
  return (
    <div className="table-scroll st-days" tabIndex={0} role="region" aria-label={label}>
      <table className="reports-table">
        <caption className="ui-visually-hidden">{label}</caption>
        <thead>
          <tr>
            <th scope="col">{colDay}</th>
            <th scope="col">{colCount}</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.day}>
              <th scope="row" className="st-days__day">
                {shortDay(d.day)}
              </th>
              <td>
                <Bar value={d.count} max={max} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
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
      <p className="kpi__value">{value}</p>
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
