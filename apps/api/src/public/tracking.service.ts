import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import type { ReportStatus } from '@sesizo/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import { trackingLinkMessage } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import type { FileStorage } from '../storage/storage.js';
import { CONFIG, DB, STORAGE } from '../tokens.js';
import type { PublicInstitution } from './public.service.js';
import { legalDeadline, makeTrackingToken, parseTrackingToken, trackingUrl } from './tracking.js';

const { reports, categories, departments, reportStatusHistory, attachments } = schema;

const NOT_FOUND = { code: 'not_found', message: 'Sesizarea nu a fost găsită. Verifică linkul.' };

/**
 * Pagina de urmărire a cetățeanului (fără cont, doar cu linkul semnat).
 * Întoarce DOAR ce poate vedea cetățeanul: fără note interne, fără nume de funcționari, fără email.
 */
@Injectable()
export class TrackingService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(STORAGE) private readonly storage: FileStorage,
    private readonly notifier: Notifier,
  ) {}

  private async locate(token: string) {
    const reportId = parseTrackingToken(token, this.config.trackingKey);
    if (!reportId) throw new NotFoundException(NOT_FOUND);
    const [row] = await this.db.execute<{
      report_id: string;
      institution_id: string;
      institution_slug: string;
    }>(sql`select * from public_find_report(${reportId})`);
    if (!row) throw new NotFoundException(NOT_FOUND);
    return {
      reportId: row.report_id,
      institutionId: row.institution_id,
      slug: row.institution_slug,
    };
  }

  async view(token: string) {
    const { reportId, institutionId, slug } = await this.locate(token);
    return withTenant(this.db, institutionId, async (tx) => {
      const [r] = await tx
        .select({
          code: reports.code,
          status: reports.status,
          title: reports.title,
          categoryName: categories.name,
          address: reports.addressText,
          departmentName: departments.name,
          redirectedTo: reports.redirectedTo,
          createdAt: reports.createdAt,
          institutionName: schema.institutions.name,
        })
        .from(reports)
        .innerJoin(categories, eq(categories.id, reports.categoryId))
        .innerJoin(schema.institutions, eq(schema.institutions.id, reports.institutionId))
        .leftJoin(departments, eq(departments.id, reports.departmentId))
        .where(and(eq(reports.id, reportId), eq(reports.institutionId, institutionId)));
      if (!r) throw new NotFoundException(NOT_FOUND);

      const steps = await tx
        .select({
          status: reportStatusHistory.toStatus,
          publicNote: reportStatusHistory.publicNote,
          at: reportStatusHistory.createdAt,
        })
        .from(reportStatusHistory)
        .where(
          and(
            eq(reportStatusHistory.reportId, reportId),
            eq(reportStatusHistory.institutionId, institutionId),
          ),
        )
        .orderBy(asc(reportStatusHistory.createdAt), asc(reportStatusHistory.id));

      const [photo] = await tx
        .select({ id: attachments.id })
        .from(attachments)
        .where(
          and(
            eq(attachments.reportId, reportId),
            eq(attachments.institutionId, institutionId),
            eq(attachments.kind, 'citizen'),
          ),
        )
        .limit(1);

      return {
        code: r.code,
        institution: { slug, name: r.institutionName },
        status: r.status as ReportStatus,
        title: r.title ?? r.categoryName,
        category: r.categoryName,
        address: r.address,
        department: r.departmentName,
        redirectedTo: r.redirectedTo,
        createdAt: r.createdAt,
        legalDeadline: legalDeadline(r.createdAt),
        hasPhoto: Boolean(photo),
        steps: steps.map((s) => ({ status: s.status, at: s.at })),
        // Mesajele primăriei către cetățean (cele mai noi primele).
        messages: steps
          .filter((s) => s.publicNote)
          .map((s) => ({ text: s.publicNote!, at: s.at }))
          .reverse(),
      };
    });
  }

  async photo(token: string): Promise<Buffer> {
    const { reportId, institutionId } = await this.locate(token);
    const [a] = await withTenant(this.db, institutionId, (tx) =>
      tx
        .select({ storageKey: attachments.storageKey })
        .from(attachments)
        .where(
          and(
            eq(attachments.reportId, reportId),
            eq(attachments.institutionId, institutionId),
            eq(attachments.kind, 'citizen'),
          ),
        )
        .limit(1),
    );
    if (!a) throw new NotFoundException(NOT_FOUND);
    return this.storage.get(a.storageKey);
  }

  /**
   * „Am deja un cod”: dacă numărul și emailul se potrivesc, trimitem linkul pe email.
   * Răspunsul e mereu același, ca să nu se poată afla ce sesizări/emailuri există.
   */
  async sendLink(inst: PublicInstitution, code: string, email: string): Promise<void> {
    const normalized = email.trim().toLowerCase();
    const [r] = await withTenant(this.db, inst.institutionId, (tx) =>
      tx
        .select({ id: reports.id, code: reports.code })
        .from(reports)
        .where(
          and(
            eq(reports.institutionId, inst.institutionId),
            eq(reports.code, code.trim().toUpperCase()),
            eq(reports.reporterEmail, normalized),
          ),
        ),
    );
    if (!r) return;
    const token = makeTrackingToken(r.id, this.config.trackingKey);
    await this.notifier.send(
      { institutionId: inst.institutionId, reportId: r.id, kind: 'tracking_link' },
      trackingLinkMessage({
        to: normalized,
        code: r.code,
        product: this.config.productName,
        trackingUrl: trackingUrl(this.config.publicBaseUrl, inst.slug, token),
      }),
    );
  }
}
