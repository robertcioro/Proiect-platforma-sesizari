import { Alert, Card } from '@sesizo/ui';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { getAudit, getAuditIntegrity } from '../../../../lib/api.server';
import { formatDateTime } from '../../../../lib/format';
import { AuditExportButton } from '../../AuditExportButton';

type SearchParams = Promise<{ actiune?: string; de_la?: string; pana_la?: string }>;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function AuditPage({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const t = await getTranslations('audit');
  // În fișierul de traduceri, punctul din numele acțiunii e scris „__” (ex. user__created).
  const actions = Object.fromEntries(
    Object.entries((await getTranslations()).raw('audit.actions') as Record<string, string>).map(
      ([key, label]) => [key.replaceAll('__', '.'), label],
    ),
  );
  const action = sp.actiune && sp.actiune in actions ? sp.actiune : undefined;
  const from = sp.de_la && DATE.test(sp.de_la) ? sp.de_la : undefined;
  const to = sp.pana_la && DATE.test(sp.pana_la) ? sp.pana_la : undefined;
  const [result, integrity] = await Promise.all([
    getAudit({ action, from, to }),
    getAuditIntegrity(),
  ]);
  const rows = result.ok ? result.data : [];

  return (
    <div className="stack">
      {integrity.ok &&
        (integrity.data.intact ? (
          <p className="audit-integrity" role="status">
            {t('intact', { count: integrity.data.checked })}
          </p>
        ) : (
          <Alert tone="error">
            {t('broken', {
              when: integrity.data.brokenAt ? formatDateTime(integrity.data.brokenAt) : '—',
            })}
          </Alert>
        ))}
      {/* Filtrele funcționează și fără JavaScript (formular GET). */}
      <form
        className="audit-filters"
        method="get"
        action="/setari/jurnal"
        aria-label={t('filters')}
      >
        <div className="ui-field">
          <label htmlFor="audit-actiune" className="ui-field__label">
            {t('action')}
          </label>
          <select
            id="audit-actiune"
            name="actiune"
            defaultValue={action ?? ''}
            className="ui-field__input"
          >
            <option value="">{t('allActions')}</option>
            {Object.entries(actions).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="ui-field">
          <label htmlFor="audit-de-la" className="ui-field__label">
            {t('from')}
          </label>
          <input
            id="audit-de-la"
            type="date"
            name="de_la"
            defaultValue={from}
            className="ui-field__input"
          />
        </div>
        <div className="ui-field">
          <label htmlFor="audit-pana-la" className="ui-field__label">
            {t('to')}
          </label>
          <input
            id="audit-pana-la"
            type="date"
            name="pana_la"
            defaultValue={to}
            className="ui-field__input"
          />
        </div>
        <div className="admin-form__actions">
          <button type="submit" className="ui-button ui-button--primary">
            {t('apply')}
          </button>
          <Link href="/setari/jurnal" className="ui-button ui-button--secondary">
            {t('reset')}
          </Link>
        </div>
      </form>

      <div className="audit-export-bar">
        <AuditExportButton
          endpoint="/admin/audit/export"
          filter={{ action, from, to }}
          fileName="jurnal-audit"
        />
        <p className="muted">{t('exportHint')}</p>
      </div>

      <Card className="table-card">
        {rows.length === 0 ? (
          <p className="empty">{t('empty')}</p>
        ) : (
          <div className="table-scroll">
            <table className="reports-table">
              <caption className="ui-visually-hidden">{t('tableCaption')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('colWhen')}</th>
                  <th scope="col">{t('colWho')}</th>
                  <th scope="col">{t('colWhat')}</th>
                  <th scope="col">{t('colDetails')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="due">{formatDateTime(r.createdAt)}</td>
                    <td>
                      {r.actorName ?? <span className="muted">{t('system')}</span>}
                      {r.actorEmail && <span className="row__meta">{r.actorEmail}</span>}
                    </td>
                    <td>{actions[r.action] ?? r.action}</td>
                    <td className="row__meta">
                      {Object.keys(r.metadata).length > 0
                        ? Object.entries(r.metadata)
                            .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
                            .join(' · ')
                        : '—'}
                      {r.ipAddress && ` · IP ${r.ipAddress}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
