import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { formatRegistration, type ReportStatus } from '@sesizo/shared';
import { and, count, desc, eq, gt, isNotNull, sql } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import { myReportsLinkMessage } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB } from '../tokens.js';
import {
  makeMyReportsToken,
  MY_REPORTS_LINK_HOURS,
  myReportsUrl,
  parseMyReportsToken,
} from './my-reports-link.js';
import type { PublicInstitution } from './public.service.js';
import { makeTrackingToken } from './tracking.js';

const { reports, categories, reportSupporters, notifications } = schema;

/** Câte linkuri „Sesizările mele” primește aceeași adresă într-o oră (la aceeași instituție). */
export const MY_REPORTS_LINKS_PER_HOUR = 3;
const MAX_ITEMS = 200;

const EXPIRED = {
  code: 'link_expired',
  message: 'Linkul nu mai este valabil. Cere unul nou.',
};

export interface MyReportItem {
  code: string;
  registration: string | null;
  category: string;
  title: string | null;
  address: string | null;
  status: ReportStatus;
  createdAt: string;
  trackingToken: string;
}

/**
 * „Sesizările mele”, fără cont: cetățeanul primește pe email un link (24 de ore) cu toate
 * sesizările trimise sau susținute de el la o instituție.
 */
@Injectable()
export class MyReportsService {
  private readonly logger = new Logger(MyReportsService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifier: Notifier,
  ) {}

  /**
   * Trimite linkul doar dacă adresa are sesizări aici (nu trimitem emailuri străinilor).
   * Răspunsul API-ului e mereu același, iar trimiterea se face în fundal, ca durata cererii
   * să nu dezvăluie dacă adresa există.
   */
  requestLink(inst: PublicInstitution, rawEmail: string): void {
    const email = rawEmail.trim().toLowerCase();
    void this.sendLink(inst, email).catch((e: Error) =>
      this.logger.error(`Linkul „Sesizările mele” nu a putut fi trimis: ${e.message}`),
    );
  }

  private async sendLink(inst: PublicInstitution, email: string): Promise<void> {
    const { known, recent } = await withTenant(this.db, inst.institutionId, async (tx) => {
      const [own] = await tx
        .select({ n: count() })
        .from(reports)
        .where(
          and(
            eq(reports.institutionId, inst.institutionId),
            sql`lower(${reports.reporterEmail}) = ${email}`,
            // Doar sesizările confirmate (o adresă scrisă greșit nu primește lista altcuiva).
            isNotNull(reports.emailConfirmedAt),
          ),
        );
      const [supported] = await tx
        .select({ n: count() })
        .from(reportSupporters)
        .where(
          and(
            eq(reportSupporters.institutionId, inst.institutionId),
            sql`lower(${reportSupporters.email}) = ${email}`,
          ),
        );
      const [sent] = await tx
        .select({ n: count() })
        .from(notifications)
        .where(
          and(
            eq(notifications.institutionId, inst.institutionId),
            eq(notifications.kind, 'my_reports_link'),
            sql`lower(${notifications.recipient}) = ${email}`,
            gt(notifications.createdAt, new Date(Date.now() - 3_600_000)),
          ),
        );
      return { known: own!.n + supported!.n > 0, recent: sent!.n };
    });
    if (!known || recent >= MY_REPORTS_LINKS_PER_HOUR) return;

    const token = makeMyReportsToken(inst.institutionId, email, this.config.myReportsKey);
    await this.notifier.send(
      { institutionId: inst.institutionId, reportId: null, kind: 'my_reports_link' },
      myReportsLinkMessage({
        to: email,
        institution: inst.name,
        product: this.config.productName,
        url: myReportsUrl(this.config.publicBaseUrl, inst.slug, token),
        hours: MY_REPORTS_LINK_HOURS,
      }),
    );
  }

  /** Lista: sesizările trimise (cu linkul autorului) și cele susținute (cu linkul de susținător). */
  async list(inst: PublicInstitution, token: string) {
    const parsed = parseMyReportsToken(token, this.config.myReportsKey);
    // Un link al altei instituții nu deschide nimic aici.
    if (!parsed || parsed.institutionId !== inst.institutionId) {
      throw new NotFoundException(EXPIRED);
    }
    const { email } = parsed;
    const columns = {
      id: reports.id,
      code: reports.code,
      registrationNumber: reports.registrationNumber,
      registrationDate: reports.registrationDate,
      category: categories.name,
      title: reports.title,
      address: reports.addressText,
      status: reports.status,
      createdAt: reports.createdAt,
    };
    const { own, supported } = await withTenant(this.db, inst.institutionId, async (tx) => ({
      own: await tx
        .select(columns)
        .from(reports)
        .innerJoin(categories, eq(categories.id, reports.categoryId))
        .where(
          and(
            eq(reports.institutionId, inst.institutionId),
            sql`lower(${reports.reporterEmail}) = ${email}`,
            // Doar sesizările confirmate (o adresă scrisă greșit nu primește lista altcuiva).
            isNotNull(reports.emailConfirmedAt),
          ),
        )
        .orderBy(desc(reports.createdAt))
        .limit(MAX_ITEMS),
      supported: await tx
        .select(columns)
        .from(reportSupporters)
        .innerJoin(reports, eq(reports.id, reportSupporters.reportId))
        .innerJoin(categories, eq(categories.id, reports.categoryId))
        .where(
          and(
            eq(reportSupporters.institutionId, inst.institutionId),
            sql`lower(${reportSupporters.email}) = ${email}`,
          ),
        )
        .orderBy(desc(reports.createdAt))
        .limit(MAX_ITEMS),
    }));

    const key = this.config.trackingKey;
    const item = (r: (typeof own)[number], viewer: 'reporter' | 'supporter'): MyReportItem => ({
      code: r.code,
      registration:
        r.registrationNumber !== null && r.registrationDate !== null
          ? formatRegistration(r.registrationNumber, r.registrationDate)
          : null,
      category: r.category,
      title: r.title,
      // Adresa scrisă de autor e a lui; susținătorul nu o vede (ca pe pagina de urmărire).
      address: viewer === 'reporter' ? r.address : null,
      status: r.status as ReportStatus,
      createdAt: r.createdAt.toISOString(),
      trackingToken: makeTrackingToken(r.id, key, viewer),
    });
    return {
      institution: { slug: inst.slug, name: inst.name },
      reported: own.map((r) => item(r, 'reporter')),
      supported: supported.map((r) => item(r, 'supporter')),
    };
  }
}
