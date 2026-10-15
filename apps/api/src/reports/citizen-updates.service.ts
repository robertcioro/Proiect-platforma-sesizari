import { Inject, Injectable } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import type { ReportStatus } from '@sesizo/shared';
import { and, desc, eq } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import { statusChangedMessage, type StatusEmailKind } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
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
  ) {}

  async afterAction(
    institutionId: string,
    reportId: string,
    action: ReportAction['type'],
    from: ReportStatus,
  ): Promise<void> {
    // O realocare internă (sesizarea era deja alocată / în lucru) nu e anunțată.
    if (action === 'assign' && (from === 'assigned' || from === 'in_progress')) return;
    const kind = STATUS_EMAIL[action];
    if (!kind) return;

    const info = await withTenant(this.db, institutionId, async (tx) => {
      const [r] = await tx
        .select({
          code: reports.code,
          email: reports.reporterEmail,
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
      ...(info.email ? [{ to: info.email, viewer: 'reporter' as const }] : []),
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
}
