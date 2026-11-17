import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { formatRegistration, type ReportStatus } from '@sesizo/shared';
import { and, asc, count, desc, eq, isNull, sql } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import {
  citizenDetailMessage,
  citizenUnsatisfiedMessage,
  trackingLinkMessage,
} from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { readFeatures } from '../features/features.service.js';
import { storageKey, type FileStorage } from '../storage/storage.js';
import { randomUUID } from 'node:crypto';
import { InvalidPhotoError, processPhoto, type ProcessedPhoto } from './photo.js';
import { CONFIG, DB, STORAGE } from '../tokens.js';
import type { PublicInstitution } from './public.service.js';
import { legalDeadline, makeTrackingToken, parseTrackingToken, trackingUrl } from './tracking.js';

const {
  reports,
  categories,
  departments,
  reportStatusHistory,
  attachments,
  reportNotes,
  reportSupporters,
  users,
} = schema;

const NOT_FOUND = { code: 'not_found', message: 'Sesizarea nu a fost găsită. Verifică linkul.' };

/** „Adaugă un detaliu”: doar cât sesizarea e deschisă, cu limite (anti-abuz). */
const DETAIL_STATUSES: readonly ReportStatus[] = ['new', 'validated', 'assigned', 'in_progress'];
export const MAX_CITIZEN_NOTES = 10;
const SHARE_STATUSES: readonly ReportStatus[] = ['validated', 'assigned', 'in_progress'];
export const MAX_CITIZEN_PHOTOS = 4;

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
    const parsed = parseTrackingToken(token, this.config.trackingKey);
    if (!parsed) throw new NotFoundException(NOT_FOUND);
    const { reportId, viewer } = parsed;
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
      viewer,
    };
  }

  async view(token: string) {
    const { reportId, institutionId, slug, viewer } = await this.locate(token);
    // Susținătorul nu vede ce a scris sau fotografiat autorul (pot fi date personale).
    const isReporter = viewer === 'reporter';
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
          feedback: reports.citizenFeedback,
          duplicateOf: reports.duplicateOf,
          registrationNumber: reports.registrationNumber,
          registrationDate: reports.registrationDate,
          emailConfirmedAt: reports.emailConfirmedAt,
          isPublic: reports.isPublic,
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

      const photos = await tx
        .select({ kind: attachments.kind, at: attachments.createdAt })
        .from(attachments)
        .where(
          and(eq(attachments.reportId, reportId), eq(attachments.institutionId, institutionId)),
        )
        .orderBy(asc(attachments.createdAt), asc(attachments.id));
      // Ce a adăugat autorul după trimitere (textele lui și pozele în plus), doar pentru el.
      const citizenNotes = isReporter
        ? await tx
            .select({ text: reportNotes.text, at: reportNotes.createdAt })
            .from(reportNotes)
            .where(
              and(
                eq(reportNotes.reportId, reportId),
                eq(reportNotes.institutionId, institutionId),
                isNull(reportNotes.authorUserId),
              ),
            )
            .orderBy(asc(reportNotes.createdAt))
        : [];
      // Poza de la trimitere are exact ora sesizării (aceeași tranzacție); cele adăugate, mai târziu.
      const citizenPhotos = photos
        .filter((p) => p.kind === 'citizen')
        .map((p, n) => ({ ...p, n, original: p.at.getTime() === r.createdAt.getTime() }));

      const features = await readFeatures(tx, institutionId);
      const [support] = await tx
        .select({ n: count() })
        .from(reportSupporters)
        .where(
          and(
            eq(reportSupporters.reportId, reportId),
            eq(reportSupporters.institutionId, institutionId),
          ),
        );

      // Sesizare unită cu alta: linkul (doar pentru citit) către sesizarea principală.
      const [main] = r.duplicateOf
        ? await tx
            .select({ id: reports.id, code: reports.code })
            .from(reports)
            .where(and(eq(reports.id, r.duplicateOf), eq(reports.institutionId, institutionId)))
        : [];

      return {
        code: r.code,
        registration:
          r.registrationNumber && r.registrationDate
            ? formatRegistration(r.registrationNumber, r.registrationDate)
            : null,
        viewer,
        // Emailul autorului încă neconfirmat (sesizarea nu e înregistrată până la confirmare).
        confirmed: r.emailConfirmedAt !== null,
        mergedInto: main
          ? {
              code: main.code,
              trackingToken: makeTrackingToken(main.id, this.config.trackingKey, 'supporter'),
            }
          : null,
        supporters: support?.n ?? 0,
        institution: { slug, name: r.institutionName },
        status: r.status as ReportStatus,
        title: r.title ?? r.categoryName,
        category: r.categoryName,
        address: isReporter ? r.address : null,
        department: r.departmentName,
        redirectedTo: r.redirectedTo,
        createdAt: r.createdAt,
        // Termenul curge de la înregistrare (confirmarea emailului); înainte, de la trimitere.
        legalDeadline: legalDeadline(r.emailConfirmedAt ?? r.createdAt),
        hasPhoto: isReporter && citizenPhotos.some((p) => p.original),
        // Poza „după”, de la echipa care a rezolvat problema.
        hasAfterPhoto: photos.some((p) => p.kind === 'after'),
        feedback: r.feedback,
        canGiveFeedback: isReporter && r.status === 'resolved' && r.feedback === null,
        canAddDetail: isReporter && DETAIL_STATUSES.includes(r.status as ReportStatus),
        // „Distribuie”: doar sesizările de pe harta publică, încă deschise, unde alții pot apăsa
        // „Mă afectează și pe mine” (pagina publică, fără poza sau adresa autorului).
        shareCode:
          r.isPublic &&
          !r.duplicateOf &&
          SHARE_STATUSES.includes(r.status as ReportStatus) &&
          features.publicMap &&
          features.supporters
            ? r.code
            : null,
        // Fiecare poză adăugată are numărul ei (/photo?n=…), în ordinea trimiterii.
        details: isReporter
          ? [
              ...citizenNotes.map((n) => ({ text: n.text, photo: null, at: n.at })),
              ...citizenPhotos
                .filter((p) => !p.original)
                .map((p) => ({ text: null, photo: p.n, at: p.at })),
            ].sort((a, b) => a.at.getTime() - b.at.getTime())
          : [],
        steps: steps.map((s) => ({ status: s.status, at: s.at })),
        // Mesajele primăriei către cetățean (cele mai noi primele).
        messages: steps
          .filter((s) => s.publicNote)
          .map((s) => ({ text: s.publicNote!, at: s.at }))
          .reverse(),
      };
    });
  }

  async photo(token: string, kind: 'citizen' | 'after' = 'citizen', n = 0): Promise<Buffer> {
    const { reportId, institutionId, viewer } = await this.locate(token);
    if (kind === 'citizen' && viewer !== 'reporter') throw new NotFoundException(NOT_FOUND);
    const [a] = await withTenant(this.db, institutionId, (tx) =>
      tx
        .select({ storageKey: attachments.storageKey })
        .from(attachments)
        .where(
          and(
            eq(attachments.reportId, reportId),
            eq(attachments.institutionId, institutionId),
            eq(attachments.kind, kind),
          ),
        )
        // Cetățean: în ordinea trimiterii (0 = poza de la sesizare); „după”: cea mai recentă.
        .orderBy(
          kind === 'citizen' ? asc(attachments.createdAt) : desc(attachments.createdAt),
          asc(attachments.id),
        )
        .offset(kind === 'citizen' ? n : 0)
        .limit(1),
    );
    if (!a) throw new NotFoundException(NOT_FOUND);
    return this.storage.get(a.storageKey);
  }

  /**
   * „Adaugă un detaliu”: autorul trimite un text și/sau o poză la sesizarea lui, cât e deschisă
   * (ex. „groapa s-a mărit”). Echipa (departamentul și responsabilul) află pe email.
   */
  async addDetail(token: string, text: string | undefined, photo: Buffer | undefined) {
    const { reportId, institutionId, viewer } = await this.locate(token);
    if (viewer !== 'reporter') throw new NotFoundException(NOT_FOUND);
    if (!text && !photo) {
      throw new BadRequestException({
        code: 'detail_empty',
        message: 'Scrie un text sau adaugă o poză.',
      });
    }
    let processed: ProcessedPhoto | undefined;
    if (photo) {
      try {
        processed = await processPhoto(photo);
      } catch (e) {
        if (e instanceof InvalidPhotoError) {
          throw new BadRequestException({ code: 'invalid_photo', message: e.message });
        }
        throw e;
      }
    }
    const result = await withTenant(this.db, institutionId, async (tx) => {
      const [r] = await tx
        .select({
          status: reports.status,
          code: reports.code,
          title: reports.title,
          category: categories.name,
          departmentEmail: departments.email,
          assigneeEmail: users.email,
        })
        .from(reports)
        .innerJoin(categories, eq(categories.id, reports.categoryId))
        .leftJoin(departments, eq(departments.id, reports.departmentId))
        .leftJoin(users, eq(users.id, reports.assigneeId))
        .where(and(eq(reports.id, reportId), eq(reports.institutionId, institutionId)))
        .for('update', { of: reports });
      if (!r) throw new NotFoundException(NOT_FOUND);
      if (!DETAIL_STATUSES.includes(r.status as ReportStatus)) {
        throw new ConflictException({
          code: 'detail_not_possible',
          message: 'Sesizarea este încheiată: nu se mai pot adăuga detalii.',
        });
      }
      const own = (table: typeof reportNotes | typeof attachments) =>
        and(eq(table.reportId, reportId), eq(table.institutionId, institutionId));
      const tooMany = () =>
        new ConflictException({
          code: 'detail_limit',
          message: 'Ai adăugat deja numărul maxim de detalii la această sesizare.',
        });
      if (text) {
        const [{ n } = { n: 0 }] = await tx
          .select({ n: count() })
          .from(reportNotes)
          .where(and(own(reportNotes), isNull(reportNotes.authorUserId)));
        if (n >= MAX_CITIZEN_NOTES) throw tooMany();
        await tx.insert(reportNotes).values({ institutionId, reportId, authorUserId: null, text });
      }
      if (processed) {
        const [{ n } = { n: 0 }] = await tx
          .select({ n: count() })
          .from(attachments)
          .where(and(own(attachments), eq(attachments.kind, 'citizen')));
        if (n >= MAX_CITIZEN_PHOTOS) throw tooMany();
        const fileId = randomUUID();
        const key = storageKey(institutionId, reportId, fileId);
        await tx.insert(attachments).values({
          id: fileId,
          institutionId,
          reportId,
          kind: 'citizen',
          uploadedBy: null,
          storageKey: key,
          contentType: processed.contentType,
          sizeBytes: processed.data.length,
          width: processed.width,
          height: processed.height,
        });
        // În aceeași tranzacție: dacă scrierea fișierului eșuează, nici rândul nu rămâne.
        await this.storage.put(key, processed.data);
      }
      await tx.update(reports).set({ updatedAt: new Date() }).where(eq(reports.id, reportId));
      return {
        code: r.code,
        title: r.title ?? r.category,
        recipients: [
          ...new Set([r.departmentEmail, r.assigneeEmail].filter((e): e is string => Boolean(e))),
        ],
      };
    });

    for (const to of result.recipients) {
      await this.notifier.send(
        { institutionId, reportId, kind: 'citizen_detail' },
        citizenDetailMessage({
          to,
          code: result.code,
          title: result.title,
          text: text ?? null,
          withPhoto: Boolean(processed),
          url: `${this.config.staffBaseUrl}/?id=${reportId}`,
          product: this.config.productName,
        }),
      );
    }
  }

  /**
   * Părerea cetățeanului după rezolvare: mulțumit → închisă; nemulțumit → redeschisă (în lucru),
   * iar echipa (departamentul și responsabilul) primește comentariul pe email.
   */
  async feedback(token: string, satisfied: boolean, comment: string | undefined): Promise<void> {
    const { reportId, institutionId, viewer } = await this.locate(token);
    // Doar autorul sesizării poate confirma rezolvarea sau o poate redeschide.
    if (viewer !== 'reporter') throw new NotFoundException(NOT_FOUND);
    const notify = await withTenant(this.db, institutionId, async (tx) => {
      const [r] = await tx
        .select({
          status: reports.status,
          feedback: reports.citizenFeedback,
          code: reports.code,
          title: reports.title,
          category: categories.name,
          departmentEmail: departments.email,
          assigneeEmail: users.email,
        })
        .from(reports)
        .innerJoin(categories, eq(categories.id, reports.categoryId))
        .leftJoin(departments, eq(departments.id, reports.departmentId))
        .leftJoin(users, eq(users.id, reports.assigneeId))
        .where(and(eq(reports.id, reportId), eq(reports.institutionId, institutionId)))
        .for('update', { of: reports });
      if (!r) throw new NotFoundException(NOT_FOUND);
      if (r.status !== 'resolved' || r.feedback !== null) {
        throw new ConflictException({
          code: 'feedback_not_possible',
          message: 'Părerea se poate da o singură dată, după ce sesizarea a fost rezolvată.',
        });
      }
      const to = satisfied ? 'closed' : 'in_progress';
      await tx
        .update(reports)
        .set({
          status: to,
          citizenFeedback: satisfied ? 'satisfied' : 'unsatisfied',
          citizenFeedbackAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(reports.id, reportId));
      await tx.insert(reportStatusHistory).values({
        institutionId,
        reportId,
        fromStatus: 'resolved',
        toStatus: to,
        actorUserId: null,
        note: satisfied
          ? 'Cetățeanul a confirmat rezolvarea.'
          : `Cetățeanul nu este mulțumit${comment ? `: ${comment}` : '.'}`,
      });
      if (!satisfied && comment) {
        await tx
          .insert(reportNotes)
          .values({ institutionId, reportId, authorUserId: null, text: comment });
      }
      if (satisfied) return null;
      return {
        code: r.code,
        title: r.title ?? r.category,
        recipients: [
          ...new Set([r.departmentEmail, r.assigneeEmail].filter((e): e is string => Boolean(e))),
        ],
      };
    });

    if (notify) {
      for (const to of notify.recipients) {
        await this.notifier.send(
          { institutionId, reportId, kind: 'citizen_unsatisfied' },
          citizenUnsatisfiedMessage({
            to,
            code: notify.code,
            title: notify.title,
            comment: comment ?? null,
            url: `${this.config.staffBaseUrl}/?id=${reportId}`,
            product: this.config.productName,
          }),
        );
      }
    }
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
