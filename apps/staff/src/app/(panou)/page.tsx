import { Alert, Card, StatusBadge } from '@sesizo/ui';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import {
  getAppointmentSetup,
  getMapItems,
  getMe,
  getReport,
  getReports,
  getReportStats,
  type ReportFilter,
  type ReportListItem,
} from '../../lib/api.server';
import { publicBaseUrl } from '../../lib/config';
import { daysUntil, relativeTime, reportTitle, statusTone } from '../../lib/format';
import { GettingStarted } from './GettingStarted';
import { ReportDetailPanel } from './ReportDetailPanel';
import { ReportsKeys } from './ReportsKeys';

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
  const ti = await getTranslations('intake');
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
  const me = await getMe();
  const portalUrl = await publicBaseUrl();
  // Programări pornite de platformă, dar încă neconfigurate: adminul primește un pas de urmat.
  const appointmentsToSetUp =
    me?.role === 'admin' && me.institution.features.appointments
      ? await getAppointmentSetup().then((r) => r.ok && r.data.services.length === 0)
      : false;
  // Harta orașului pornită, dar goală: adminul află unde se pun avariile și lucrările.
  const cityMapEmpty =
    me?.role === 'admin' && me.institution.features.cityMap
      ? await getMapItems('all').then((r) => r.ok && r.data.length === 0)
      : false;
  const hour = Number(
    new Intl.DateTimeFormat('ro-RO', {
      timeZone: 'Europe/Bucharest',
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(new Date()),
  );
  const firstName = me?.name.split(' ')[0] ?? '';
  const greeting = t(
    hour < 12 ? 'greetingMorning' : hour < 18 ? 'greetingDay' : 'greetingEvening',
    {
      name: firstName,
    },
  );
  const kpis: Array<{
    icon: KpiKind;
    label: string;
    value: string;
    alert?: boolean;
    /** Încă fără date: text în loc de cifră, mai mic. */
    muted?: boolean;
    hint?: string;
    filter?: string;
    spark?: { values: number[]; label: string };
  }> = [
    {
      icon: 'new',
      label: t('kpiNewToday'),
      value: String(stats.data.newToday),
      filter: 'nou',
      spark: {
        values: stats.data.last7.received,
        label: t('sparkReceived', { values: stats.data.last7.received.join(', ') }),
      },
    },
    { icon: 'progress', label: t('kpiInProgress'), value: String(stats.data.inProgress) },
    {
      icon: 'overdue',
      label: t('kpiOverdue'),
      value: String(stats.data.overdue),
      alert: stats.data.overdue > 0,
      filter: 'depasit',
    },
    {
      icon: 'time',
      spark: {
        values: stats.data.last7.resolved,
        label: t('sparkResolved', { values: stats.data.last7.resolved.join(', ') }),
      },
      label: t('kpiAvgResolution'),
      muted: avg === null,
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
        <nav className="view-switch" aria-label={t('viewLabel')}>
          <span className="view-switch__item" aria-current="page">
            {t('viewList')}
          </span>
          <Link href="/harta" className="view-switch__item">
            {t('viewMap')}
          </Link>
          <Link href="/coloane" className="view-switch__item">
            {t('viewColumns')}
          </Link>
        </nav>
        {/* Sesizare primită la telefon, la ghișeu sau pe hârtie: o introduce funcționarul. */}
        <Link href="/sesizare-noua" className="ui-button ui-button--primary page-header__action">
          {ti('newButton')}
        </Link>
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

      <p className="greeting">
        <strong>{greeting}</strong>{' '}
        {t('summary', {
          new: stats.data.newToday,
          validate: stats.data.toValidate,
          overdue: stats.data.overdue,
        })}
      </p>

      {me && <GettingStarted role={me.role} />}

      {cityMapEmpty && (
        <Alert tone="info">
          {t('cityMapSetup')} <Link href="/harta/puncte">{t('cityMapSetupLink')}</Link>
        </Alert>
      )}

      {appointmentsToSetUp && (
        <Alert tone="info">
          {t('appointmentsSetup')}{' '}
          <Link href="/setari/programari">{t('appointmentsSetupLink')}</Link>
        </Alert>
      )}

      <section aria-label={t('kpiLabel')} className="kpis">
        {kpis.map((k) => {
          const body = (
            <>
              <div className="kpi__head">
                <KpiIcon kind={k.icon} />
                <p className="kpi__label">{k.label}</p>
              </div>
              <p className={k.muted ? 'kpi__value kpi__value--muted' : 'kpi__value'}>{k.value}</p>
              {k.hint && <p className="kpi__hint">{k.hint}</p>}
              {/* O linie dreaptă pe zero nu spune nimic: graficul apare doar când are ce arăta. */}
              {k.spark && k.spark.values.some((v) => v > 0) && (
                <Sparkline values={k.spark.values} label={k.spark.label} />
              )}
            </>
          );
          const cls = `${k.alert ? 'kpi kpi--alert' : 'kpi'}${filtru && k.filter === filtru ? ' kpi--active' : ''}`;
          // Cifrele cu filtru sunt linkuri: un clic arată doar acele sesizări.
          return k.filter ? (
            <Link
              key={k.label}
              href={href({ filtru: filtru === k.filter ? undefined : k.filter, q, confirmate })}
              className={`${cls} kpi--link`}
              aria-current={filtru === k.filter ? 'page' : undefined}
            >
              {body}
            </Link>
          ) : (
            <div key={k.label} className={cls}>
              {body}
            </div>
          );
        })}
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
            {q && (
              <Link href={href({ filtru, confirmate })} className="chip chip--clear">
                {t('clearSearch')}
              </Link>
            )}
          </nav>

          {/* Nu e un filtru ca celelalte, ci o bifă care se adaugă oricărui filtru. */}
          <div className="unconfirmed-toggle">
            <Link
              href={href({ filtru, q, confirmate: !confirmate })}
              className="unconfirmed-toggle__link"
              aria-current={confirmate ? 'true' : undefined}
            >
              <span className="unconfirmed-toggle__box" aria-hidden="true">
                {confirmate ? '✓' : ''}
              </span>
              {t('filterHideUnconfirmed')}
              <span className="ui-visually-hidden">
                {' '}
                {confirmate ? t('toggleOn') : t('toggleOff')}
              </span>
            </Link>
            <span className="muted small">{t('hideUnconfirmedHint')}</span>
          </div>

          {/* Scurtăturile, la cerere: pentru cine lucrează cu tastatura. */}
          <details className="keys-hint muted small">
            <summary>{t('keysTitle')}</summary>
            <p>{t('keysHint')}</p>
          </details>
          {reports.length === 0 ? (
            filtru || q || confirmate ? (
              <div className="empty">
                <p>{t('emptyFiltered')}</p>
                <Link href="/">{t('emptyShowAll')}</Link>
              </div>
            ) : (
              <div className="empty">
                <p>
                  <strong>{t('empty')}</strong>
                </p>
                <p>{t('emptyHelp')}</p>
                {portalUrl && me && (
                  <a href={`${portalUrl}/${me.institution.slug}`} target="_blank" rel="noopener">
                    {t('emptyPortal')}
                  </a>
                )}
              </div>
            )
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
                      channelLabel={r.channel === 'online' ? null : ti(`received_${r.channel}`)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <ReportsKeys
          links={reports.map((r) => href({ filtru, q, id: r.id, confirmate }))}
          selected={reports.findIndex((r) => r.id === selectedId)}
          closeHref={href({ filtru, q, confirmate })}
        />
        {detail?.ok ? (
          <ReportDetailPanel report={detail.data} closeHref={href({ filtru, q, confirmate })} />
        ) : (
          reports.length > 0 && <p className="select-hint muted">{t('selectHint')}</p>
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
  channelLabel,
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
  /** Primită de funcționar: „la telefon”, „la ghișeu”…; null pentru cele din portal. */
  channelLabel: string | null;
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
          {channelLabel && <> · {channelLabel}</>}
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
      <td className={r.isOverdue ? 'due due--overdue' : 'due'}>
        {dueLabel}
        {!r.unconfirmed && <DueBar createdAt={r.createdAt} dueAt={r.dueAt} overdue={r.isOverdue} />}
      </td>
    </tr>
  );
}

/** Banda de termen: cât a trecut din timpul dat pentru sesizare (decor; textul spune tot). */
function DueBar({
  createdAt,
  dueAt,
  overdue,
}: {
  createdAt: string;
  dueAt: string;
  overdue: boolean;
}) {
  const start = new Date(createdAt).getTime();
  const end = new Date(dueAt).getTime();
  const used = overdue
    ? 1
    : Math.min(1, Math.max(0, (Date.now() - start) / Math.max(1, end - start)));
  const tone = overdue ? 'over' : used > 0.75 ? 'soon' : 'ok';
  return (
    <span className="due-bar" aria-hidden="true">
      <span
        className={`due-bar__fill due-bar__fill--${tone}`}
        style={{ width: `${Math.round(used * 100)}%` }}
      />
    </span>
  );
}

/** Mini-grafic pe 7 zile (linia se desenează la încărcare). Cititoarele de ecran primesc cifrele. */
function Sparkline({ values, label }: { values: number[]; label: string }) {
  const max = Math.max(1, ...values);
  const points = values
    .map((v, i) => `${(i * 94) / Math.max(1, values.length - 1) + 1},${33 - (v / max) * 30}`)
    .join(' ');
  return (
    <svg
      className="kpi__spark"
      viewBox="0 0 96 36"
      width="96"
      height="36"
      role="img"
      aria-label={label}
    >
      <polyline
        points={points}
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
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
