import { Alert, Card } from '@sesizo/ui';
import { getTranslations } from 'next-intl/server';
import { getPlatformInstitutions } from '../../../../lib/api.server';
import { publicBaseUrl } from '../../../../lib/config';
import { formatDateTime } from '../../../../lib/format';
import Link from 'next/link';
import { FeaturesEditor, InviteAdmin, StartSupport, SuspendToggle } from '../PlatformAdmin';
import { AuditExportButton } from '../../AuditExportButton';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';

export default async function PlatformPage({
  searchParams,
}: {
  searchParams: Promise<{ lansata?: string; i?: string; suport?: string; functii?: string }>;
}) {
  // Din căutarea rapidă: instituția evidențiată și, eventual, un formular deschis direct.
  const { lansata, i: focus, suport, functii } = await searchParams;
  const t = await getTranslations('platform');
  const [result, publicUrl] = await Promise.all([getPlatformInstitutions(), publicBaseUrl()]);
  const institutions = result.ok ? result.data : [];

  return (
    <>
      <div className="page-head">
        <h1>{t('title')}</h1>
        <p className="muted">{t('intro')}</p>
      </div>
      <div className="platform-actions">
        <Link href="/platforma/implementare" className="ui-button ui-button--primary">
          + {t('implement')}
        </Link>
        <AuditExportButton
          endpoint={`/platform/institutions/${PLATFORM_INSTITUTION_ID}/audit/export`}
          fileName="jurnal-audit-platforma"
          label={t('platformJournal')}
        />
      </div>
      {lansata && <Alert>{t('launchedNotice')}</Alert>}
      <Card className="table-card">
        <div className="table-scroll" tabIndex={0} role="region" aria-label={t('tableCaption')}>
          <table className="reports-table admin-table">
            <caption className="ui-visually-hidden">{t('tableCaption')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('colInstitution')}</th>
                <th scope="col" className="num">
                  {t('colStaff')}
                </th>
                <th scope="col" className="num">
                  {t('colReports')}
                </th>
                <th scope="col">{t('colActivity')}</th>
                <th scope="col">{t('colActions')}</th>
              </tr>
            </thead>
            <tbody>
              {institutions.map((i) => (
                <tr
                  key={i.id}
                  id={`inst-${i.id}`}
                  className={
                    [
                      i.suspendedAt ? 'row--inactive' : '',
                      [focus, suport, functii].includes(i.id) ? 'row--focus' : '',
                    ]
                      .filter(Boolean)
                      .join(' ') || undefined
                  }
                >
                  <td>
                    <strong>{i.name}</strong>
                    <span className="row__meta">
                      {publicUrl ? (
                        <a href={`${publicUrl}/${i.slug}`} target="_blank" rel="noopener">
                          /{i.slug}
                        </a>
                      ) : (
                        `/${i.slug}`
                      )}
                      {i.suspendedAt && (
                        <span className="due--overdue">
                          {' · '}
                          {t('suspendedSince', { date: formatDateTime(i.suspendedAt) })}
                        </span>
                      )}
                      {!i.launchedAt && (
                        <span className="draft-badge">
                          {' · '}
                          {t('draft', { step: i.onboardingStep })}
                        </span>
                      )}
                      {i.launchedAt && i.adminCount === 0 && (
                        <span className="due--overdue"> · {t('noAdmin')}</span>
                      )}
                    </span>
                  </td>
                  <td className="num">{i.staffCount}</td>
                  <td className="num">{i.reportsThisMonth}</td>
                  <td>
                    <span className="row__meta">
                      {t('lastLogin')}: {i.lastLoginAt ? formatDateTime(i.lastLoginAt) : '—'}
                    </span>
                    <span className="row__meta">
                      {t('lastReport')}: {i.lastReportAt ? formatDateTime(i.lastReportAt) : '—'}
                    </span>
                  </td>
                  <td className="admin-actions">
                    <div className="admin-actions__buttons">
                      {!i.launchedAt && (
                        <Link
                          href={`/platforma/implementare/${i.id}`}
                          className="ui-button ui-button--primary"
                          aria-label={t('continueFor', { name: i.name })}
                        >
                          {t('continueImplementation')}
                        </Link>
                      )}
                      {i.launchedAt && !i.suspendedAt && (
                        <StartSupport
                          institutionId={i.id}
                          name={i.name}
                          defaultOpen={suport === i.id}
                        />
                      )}
                      {i.launchedAt && !i.suspendedAt && (
                        <InviteAdmin institutionId={i.id} name={i.name} />
                      )}
                      <FeaturesEditor
                        institutionId={i.id}
                        name={i.name}
                        features={i.features}
                        defaultOpen={functii === i.id}
                      />
                      <SuspendToggle
                        institutionId={i.id}
                        name={i.name}
                        suspended={Boolean(i.suspendedAt)}
                      />
                      <AuditExportButton
                        endpoint={`/platform/institutions/${i.id}/audit/export`}
                        fileName={`jurnal-audit-${i.slug}`}
                        label={t('auditExport')}
                        ariaLabel={t('auditExportFor', { name: i.name })}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
