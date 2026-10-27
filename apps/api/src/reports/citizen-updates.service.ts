import { Inject, Injectable } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import type { ReportStatus } from '@sesizo/shared';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import { reportMergedMessage, statusChangedMessage, type StatusEmailKind } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { PulseService } from '../platform/pulse.service.js';
import { makeTrackingToken, trackingUrl } from '../public/tracking.js';
import { CONFIG, DB } from '../tokens.js';
import type { ReportAction } from './report-actions.js';

const { reports, departments, reportStatusHistory, institutions, reportSupporters } = schema;

// Ce acțiuni anunță cetățeanul pe email (închiderea și redeschiderea nu).
const STATUS_EMAIL: Partial<Record<ReportAction['type'], StatusEmailKind>> = {
  validate: 'validated',
  assign: 'assigned',
  start: 'in_progress',
  resolve: 'resolved',
  reject: 'rejected',
  redirect: 'redirected',
};

/**
 * Anunță cetățeanul pe email după o schimbare de status (de la operator sau de la echipa din teren).
 * Se apelează DUPĂ salvare; o problemă la email nu anulează acțiunea (retrimitere automată).
 */
@Injectable()
export class CitizenUpdatesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifier: Notifier,
    private readonly pulse: PulseService,
  ) {}

  async afterAction(
    institutionId: string,
    reportId: string,
    action: ReportAction['type'],
    from: ReportStatus,
  ): Promise<void> {
    // Tabloul platformei: o rezolvare apare în „pulsul” în timp real.
    if (action === 'resolve') this.pulse.report(institutionId, reportId, 'resolved');
    // O realocare internă (sesizarea era deja alocată / în lucru) nu e anunțată.
    if (action === 'assign' && (from === 'assigned' || from === 'in_progress')) return;
    const kind = STATUS_EMAIL[action];
    if (!kind) return;

    const info = await withTenant(this.db, institutionId, async (tx) => {
      const [r] = await tx
        .select({
          code: reports.code,
          email: reports.reporterEmail,
          emailConfirmedAt: reports.emailConfirmedAt,
          department: departments.name,
          redirectedTo: reports.redirectedTo,
          institution: institutions.name,
          slug: institutions.slug,
        })
        .from(reports)
        .innerJoin(institutions, eq(institutions.id, reports.institutionId))
        .leftJoin(departments, eq(departments.id, reports.departmentId))
        .where(and(eq(reports.id, reportId), eq(reports.institutionId, institutionId)));
      const [last] = await tx
        .select({ publicNote: reportStatusHistory.publicNote })
        .from(reportStatusHistory)
        .where(
          and(
            eq(reportStatusHistory.reportId, reportId),
            eq(reportStatusHistory.institutionId, institutionId),
          ),
        )
        .orderBy(desc(reportStatusHistory.createdAt), desc(reportStatusHistory.id))
        .limit(1);
      const supporters = await tx
        .select({ email: reportSupporters.email })
        .from(reportSupporters)
        .where(
          and(
            eq(reportSupporters.reportId, reportId),
            eq(reportSupporters.institutionId, institutionId),
          ),
        );
      return r
        ? { ...r, publicNote: last?.publicNote ?? null, supporters: supporters.map((x) => x.email) }
        : null;
    });
    if (!info) return;

    // Autorul primește linkul lui; susținătorii, linkul doar pentru citit.
    const recipients = [
      // O adresă neconfirmată nu primește nimic (putea fi scrisă de altcineva).
      ...(info.email && info.emailConfirmedAt
        ? [{ to: info.email, viewer: 'reporter' as const }]
        : []),
      ...info.supporters
        .filter((e) => e !== info.email)
        .map((to) => ({ to, viewer: 'supporter' as const })),
    ];
    for (const { to, viewer } of recipients) {
      const token = makeTrackingToken(reportId, this.config.trackingKey, viewer);
      await this.notifier.send(
        { institutionId, reportId, kind: `status_${kind}` },
        statusChangedMessage({
          to,
          kind,
          code: info.code,
          institution: info.institution,
          product: this.config.productName,
          trackingUrl: trackingUrl(this.config.publicBaseUrl, info.slug, token),
          department: info.department,
          redirectedTo: info.redirectedTo,
          publicNote: info.publicNote,
          supporter: viewer === 'supporter',
        }),
      );
    }
  }

  /**
   * După îmbinare: autorul și susținătorii duplicatului primesc linkul sesizării principale
   * (link de susținător; dacă sunt chiar autorul principalei, linkul lor obișnuit).
   */
  async afterMerge(institutionId: string, duplicateId: string, mainId: string): Promise<void> {
    const info = await withTenant(this.db, institutionId, async (tx) => {
      const rows = await tx
        .select({
          id: reports.id,
          code: reports.code,
          email: reports.reporterEmail,
          emailConfirmedAt: reports.emailConfirmedAt,
          institution: institutions.name,
          slug: institutions.slug,
        })
        .from(reports)
        .innerJoin(institutions, eq(institutions.id, reports.institutionId))
        .where(
          and(eq(reports.institutionId, institutionId), inArray(reports.id, [duplicateId, mainId])),
        );
      const supporters = await tx
        .select({ email: reportSupporters.email })
        .from(reportSupporters)
        .where(
          and(
            eq(reportSupporters.reportId, duplicateId),
            eq(reportSupporters.institutionId, institutionId),
          ),
        );
      const dup = rows.find((r) => r.id === duplicateId);
      const main = rows.find((r) => r.id === mainId);
      return dup && main ? { dup, main, supporters: supporters.map((x) => x.email) } : null;
    });
    if (!info) return;

    const dupReporter = info.dup.email && info.dup.emailConfirmedAt ? [info.dup.email] : [];
    const recipients = new Set([...dupReporter, ...info.supporters]);
    for (const to of recipients) {
      const viewer = to === info.main.email ? 'reporter' : 'supporter';
      const token = makeTrackingToken(mainId, this.config.trackingKey, viewer);
      await this.notifier.send(
        { institutionId, reportId: duplicateId, kind: 'report_merged' },
        reportMergedMessage({
          to,
          duplicateCode: info.dup.code,
          mainCode: info.main.code,
          institution: info.dup.institution,
          product: this.config.productName,
          trackingUrl: trackingUrl(this.config.publicBaseUrl, info.dup.slug, token),
        }),
      );
    }
  }
}
