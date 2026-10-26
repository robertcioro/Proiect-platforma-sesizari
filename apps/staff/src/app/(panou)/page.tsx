import { Card, StatusBadge } from '@sesizo/ui';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import {
  getMe,
  getReport,
  getReports,
  getReportStats,
  type ReportFilter,
  type ReportListItem,
} from '../../lib/api.server';
import { daysUntil, relativeTime, reportTitle, statusTone } from '../../lib/format';
import { ReportDetailPanel } from './ReportDetailPanel';

type SearchParams = Promise<{ filtru?: string; q?: string; id?: string; confirmate?: string }>;

const FILTERS: Record<string, ReportFilter> = { nou: 'new', depasit: 'overdue', mie: 'mine' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Adresa paginii cu parametrii dați (filtru, căutare, sesizarea selectată). */
function href(params: {
  filtru?: string | undefined;
  q?: string | undefined;
  id?: string | undefined;
  confirmate?: boolean | undefined;
}) {
  const p = new URLSearchParams();
  if (params.filtru) p.set('filtru', params.filtru);
  if (params.confirmate) p.set('confirmate', '1');
  if (params.q) p.set('q', params.q);
  if (params.id) p.set('id', params.id);
  const s = p.toString();
  return s ? `/?${s}` : '/';
}

export default async function ReportsPage({ searchParams }: { searchParams: SearchParams }) {
  // Executantul are propria vedere, pe telefon: „Lucrările mele”.
  const role = (await getMe())?.role;
  if (role === 'field_worker') redirect('/teren');
  // Proprietarul platformei nu lucrează pe sesizările unei primării (decât în modul suport).
  if (role === 'super_admin') redirect('/platforma');
  const sp = await searchParams;
  const filtru = sp.filtru && sp.filtru in FILTERS ? sp.filtru : undefined;
  const q = sp.q?.trim().slice(0, 100) || undefined;
  const selectedId = sp.id && UUID.test(sp.id) ? sp.id : undefined;
  // Ascunde sesizările cu emailul încă neconfirmat.
  const confirmate = sp.confirmate === '1';

  const t = await getTranslations('reports');
  const ts = await getTranslations('statuses');

  const [list, stats, detail] = await Promise.all([
    getReports(filtru ? FILTERS[filtru]! : 'all', q, confirmate),
    getReportStats(),
    selectedId ? getReport(selectedId) : Promise.resolve(null),
  ]);

  // Executantul nu are acces la lista generală (vine vederea lui la Pasul 3).
  if (!list.ok || !stats.ok) {
    return (
      <div className="stack">
        <h1>{t('title')}</h1>
        <Card>
          <p>{t('fieldWorkerNotice')}</p>
        </Card>
      </div>
    );
  }

  const reports = list.data;
  const avg = stats.data.avgResolutionDays;
  const kpis = [
    { icon: 'new', label: t('kpiNewToday'), value: String(stats.data.newToday) },
    { icon: 'progress', label: t('kpiInProgress'), value: String(stats.data.inProgress) },
    {
      icon: 'overdue',
      label: t('kpiOverdue'),
      value: String(stats.data.overdue),
      alert: stats.data.overdue > 0,
    },
    {
      icon: 'time',
      label: t('kpiAvgResolution'),
      value:
        avg === null
          ? t('avgNone')
          : t('avgDays', {
              days: new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 }).format(avg),
            }),
      hint: t('avgHint'),
    },
  ];
  const filters = [
    { key: undefined, label: t('filterAll') },
    { key: 'nou', label: t('filterNewCount', { count: stats.data.toValidate }) },
    { key: 'depasit', label: t('filterOverdue') },
    { key: 'mie', label: t('filterMine') },
  ];

  return (
    <div className="reports-page">
      <header className="page-header">
        <h1>{t('title')}</h1>
        {/* Căutarea funcționează și fără JavaScript (formular GET). */}
        <form className="search" role="search" action="/" method="get">
          {filtru && <input type="hidden" name="filtru" value={filtru} />}
          {confirmate && <input type="hidden" name="confirmate" value="1" />}
          <label htmlFor="cautare" className="ui-visually-hidden">
            {t('searchLabel')}
          </label>
          <input
            id="cautare"
            name="q"
            type="search"
            defaultValue={q}
            placeholder={t('searchPlaceholder')}
            className="ui-field__input search__input"
          />
          <button type="submit" className="ui-button ui-button--secondary">
            {t('searchButton')}
          </button>
        </form>
      </header>

      <section aria-label={t('kpiLabel')} className="kpis">
        {kpis.map((k) => (
          <div key={k.label} className={k.alert ? 'kpi kpi--alert' : 'kpi'}>
            <KpiIcon kind={k.icon as KpiKind} />
            <div className="kpi__body">
              <p className="kpi__label">{k.label}</p>
              <p className="kpi__value">{k.value}</p>
              {'hint' in k && k.hint && <p className="kpi__hint">{k.hint}</p>}
            </div>
          </div>
        ))}
      </section>

      <div className={detail?.ok ? 'workspace workspace--with-detail' : 'workspace'}>
        <section className="list-card">
          <nav aria-label={t('filtersLabel')} className="chips">
            {filters.map((f) => (
              <Link
                key={f.label}
                href={href({ filtru: f.key, q, confirmate })}
                className="chip"
                aria-current={filtru === f.key ? 'page' : undefined}
              >
                {f.label}
              </Link>
            ))}
            <Link
              href={href({ filtru, q, confirmate: !confirmate })}
              className="chip"
              aria-current={confirmate ? 'page' : undefined}
            >
              {t('filterHideUnconfirmed')}
            </Link>
            {q && (
              <Link href={href({ filtru, confirmate })} className="chip chip--clear">
                {t('clearSearch')}
              </Link>
            )}
          </nav>

          {reports.length === 0 ? (
            <p className="empty">{filtru || q ? t('emptyFiltered') : t('empty')}</p>
          ) : (
            <div className="table-scroll">
              <table className="reports-table">
                <caption className="ui-visually-hidden">{t('tableCaption')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('colReport')}</th>
                    <th scope="col">{t('colCategory')}</th>
                    <th scope="col">{t('colStatus')}</th>
                    <th scope="col">{t('colDue')}</th>
                  </tr>
                </thead>
                <tbody>
                  {reports.map((r) => (
                    <Row
                      key={r.id}
                      report={r}
                      selected={r.id === selectedId}
                      link={href({ filtru, q, id: r.id, confirmate })}
                      statusLabel={ts(r.status)}
                      dueLabel={dueLabel(r, t)}
                      overdueLabel={t('overdueBy', { days: Math.abs(daysUntil(r.dueAt)) })}
                      noAddress={t('noAddress')}
                      supportersLabel={
                        r.supporters > 0 ? t('supporters', { count: r.supporters }) : null
                      }
                      unconfirmedLabel={t('unconfirmed')}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {detail?.ok ? (
          <ReportDetailPanel report={detail.data} closeHref={href({ filtru, q, confirmate })} />
        ) : (
          <p className="select-hint muted">{t('selectHint')}</p>
        )}
      </div>
    </div>
  );
}

function dueLabel(r: ReportListItem, t: (k: string, v?: Record<string, number>) => string) {
  // Neconfirmată: termenul pornește abia la înregistrare.
  if (r.unconfirmed) return t('dueNotStarted');
  if (r.isOverdue) return t('overdueShort');
  return t('daysLeft', { days: Math.max(0, daysUntil(r.dueAt)) });
}

function Row({
  report: r,
  selected,
  link,
  statusLabel,
  dueLabel,
  overdueLabel,
  noAddress,
  supportersLabel,
  unconfirmedLabel,
}: {
  report: ReportListItem;
  selected: boolean;
  link: string;
  statusLabel: string;
  dueLabel: string;
  overdueLabel: string;
  noAddress: string;
  supportersLabel: string | null;
  unconfirmedLabel: string;
}) {
  return (
    <tr className={selected ? 'row row--selected' : 'row'}>
      <td>
        {/* Linkul acoperă tot rândul (CSS), dar pentru cititoarele de ecran e titlul sesizării. */}
        <Link href={link} className="row__link" aria-current={selected ? 'true' : undefined}>
          {reportTitle(r.description, r.category.name, r.title)}
        </Link>
        <span className="row__meta">
          {r.code} · {r.address ?? noAddress} · {relativeTime(r.createdAt)}
          {supportersLabel && <> · {supportersLabel}</>}
        </span>
      </td>
      <td>{r.category.name}</td>
      <td>
        {r.unconfirmed ? (
          <StatusBadge tone="new" label={unconfirmedLabel} />
        ) : r.isOverdue ? (
          <StatusBadge tone={statusTone(r.status)} label={overdueLabel} overdue />
        ) : (
          <StatusBadge tone={statusTone(r.status)} label={statusLabel} />
        )}
      </td>
      <td className={r.isOverdue ? 'due due--overdue' : 'due'}>{dueLabel}</td>
    </tr>
  );
}

type KpiKind = 'new' | 'progress' | 'overdue' | 'time';
const KPI_PATHS: Record<KpiKind, string> = {
  new: 'M12 5v14M5 12h14',
  progress: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  overdue: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8v5M12 16.5v.5',
  time: 'M5 12.5l4.5 4.5L19 7.5',
};

/** Iconița colorată de lângă o cifră (doar decor: eticheta e scrisă). */
function KpiIcon({ kind }: { kind: KpiKind }) {
  return (
    <span className={`kpi__icon kpi__icon--${kind}`} aria-hidden="true">
      <svg
        viewBox="0 0 24 24"
        width="20"
        height="20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={KPI_PATHS[kind]} />
      </svg>
    </span>
  );
}
