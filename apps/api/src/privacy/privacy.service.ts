import { Inject, Injectable, Logger } from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { formatRegistration } from '@sesizo/shared';
import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { FileStorage } from '../storage/storage.js';
import { DB, STORAGE } from '../tokens.js';
import {
  eraseAppointments,
  eraseWaitlist,
  exportAppointments,
  exportWaitlist,
} from '../appointments/appointment-privacy.js';
import { eraseCitySubscriptions, exportCitySubscriptions } from '../city-map/city-subscriptions.js';

const {
  reports,
  reportSupporters,
  attachments,
  reportNotes,
  emailVerifications,
  notifications,
  sessions,
  institutions,
  categories,
  reportStatusHistory,
  demoRequests,
} = schema;

/** Setările instituției privind datele personale (în institutions.settings.privacy). */
export interface PrivacySettings {
  dpoName: string | null;
  dpoEmail: string | null;
  /** După câte luni de la închidere se șterg emailurile cetățenilor (6–60; implicit 24). */
  retentionMonths: number;
}

export const DEFAULT_RETENTION_MONTHS = 24;
// Statusuri după care sesizarea nu mai așteaptă nimic de la cetățean.
const FINAL_STATUSES = ['resolved', 'closed', 'rejected', 'redirected'] as const;
// Date tehnice: codurile de confirmare, emailurile trimise, sesiunile închise.
const VERIFICATIONS_DAYS = 30;
const NOTIFICATIONS_DAYS = 90;
const SESSIONS_DAYS = 30;
// Cererile de demonstrație din site (doar în instituția „Platformă”): șterse după un an.
export const DEMO_REQUESTS_DAYS = 365;
const BATCH = 500;
/** După câte ore se respinge o sesizare al cărei email n-a fost confirmat (= valabilitatea linkului). */
export const UNCONFIRMED_HOURS = 72;

export function readPrivacy(settings: unknown): PrivacySettings {
  const p = ((settings ?? {}) as { privacy?: Partial<PrivacySettings> }).privacy ?? {};
  const months = Number(p.retentionMonths);
  return {
    dpoName: typeof p.dpoName === 'string' && p.dpoName ? p.dpoName : null,
    dpoEmail: typeof p.dpoEmail === 'string' && p.dpoEmail ? p.dpoEmail : null,
    retentionMonths:
      Number.isInteger(months) && months >= 6 && months <= 60 ? months : DEFAULT_RETENTION_MONTHS,
  };
}

/** Email afișat parțial în jurnal (ex. „a***@exemplu.ro”): nu păstrăm adresa întreagă. */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  return `${(local ?? '').slice(0, 1)}***@${domain ?? ''}`;
}

/** Cine cere: emailul și/sau telefonul (telefonul există doar la sesizările primite de funcționar). */
export interface Who {
  email: string | null;
  phone: string | null;
}

/** Sesizările acelei persoane: după email (fără majuscule) sau după telefon (normalizat). */
function ownedBy(who: Who) {
  const parts = [
    ...(who.email ? [sql`lower(${reports.reporterEmail}) = ${who.email}`] : []),
    ...(who.phone ? [eq(reports.reporterPhone, who.phone)] : []),
  ];
  return parts.length ? or(...parts)! : sql`false`;
}

@Injectable()
export class PrivacyService {
  private readonly logger = new Logger('Privacy');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(STORAGE) private readonly storage: FileStorage,
  ) {}

  async settings(tx: Tx, institutionId: string): Promise<PrivacySettings> {
    const [row] = await tx
      .select({ settings: institutions.settings })
      .from(institutions)
      .where(eq(institutions.id, institutionId));
    return readPrivacy(row?.settings);
  }

  /** Tot ce știm despre un email (cerere de acces): sesizările trimise și cele susținute. */
  async exportFor(tx: Tx, institutionId: string, who: Who) {
    const { email } = who;
    const own = await tx
      .select({
        id: reports.id,
        code: reports.code,
        registrationNumber: reports.registrationNumber,
        registrationDate: reports.registrationDate,
        createdAt: reports.createdAt,
        status: reports.status,
        category: categories.name,
        description: reports.description,
        address: reports.addressText,
        name: reports.reporterName,
        phone: reports.reporterPhone,
        location: reports.location,
        citizenFeedback: reports.citizenFeedback,
      })
      .from(reports)
      .innerJoin(categories, eq(categories.id, reports.categoryId))
      .where(and(eq(reports.institutionId, institutionId), ownedBy(who)))
      .orderBy(reports.createdAt);
    const ids = own.map((r) => r.id);
    const photos = ids.length
      ? await tx
          .select({ reportId: attachments.reportId, n: sql<number>`count(*)::int` })
          .from(attachments)
          .where(and(inArray(attachments.reportId, ids), eq(attachments.kind, 'citizen')))
          .groupBy(attachments.reportId)
      : [];
    const notes = ids.length
      ? await tx
          .select({
            reportId: reportNotes.reportId,
            text: reportNotes.text,
            at: reportNotes.createdAt,
          })
          .from(reportNotes)
          .where(and(inArray(reportNotes.reportId, ids), isNull(reportNotes.authorUserId)))
      : [];
    const messages = ids.length
      ? await tx
          .select({
            reportId: reportStatusHistory.reportId,
            status: reportStatusHistory.toStatus,
            publicNote: reportStatusHistory.publicNote,
            at: reportStatusHistory.createdAt,
          })
          .from(reportStatusHistory)
          .where(inArray(reportStatusHistory.reportId, ids))
          .orderBy(reportStatusHistory.createdAt)
      : [];
    // Susținerile, programările și abonările se leagă doar de email (telefonul e doar la sesizări).
    const supported = !email
      ? []
      : await tx
          .select({ code: reports.code, since: reportSupporters.createdAt })
          .from(reportSupporters)
          .innerJoin(reports, eq(reports.id, reportSupporters.reportId))
          .where(
            and(
              eq(reportSupporters.institutionId, institutionId),
              sql`lower(${reportSupporters.email}) = ${email}`,
            ),
          );
    return {
      email,
      phone: who.phone,
      reports: own.map((r) => ({
        code: r.code,
        registration:
          r.registrationNumber && r.registrationDate
            ? formatRegistration(r.registrationNumber, r.registrationDate)
            : null,
        createdAt: r.createdAt,
        status: r.status,
        category: r.category,
        description: r.description,
        address: r.address,
        name: r.name,
        phone: r.phone,
        location: { lat: r.location.y, lng: r.location.x },
        citizenFeedback: r.citizenFeedback,
        photos: photos.find((p) => p.reportId === r.id)?.n ?? 0,
        citizenComments: notes
          .filter((n) => n.reportId === r.id)
          .map((n) => ({ text: n.text, at: n.at })),
        steps: messages
          .filter((m) => m.reportId === r.id)
          .map((m) => ({ status: m.status, at: m.at, messageFromInstitution: m.publicNote })),
      })),
      supported,
      appointments: email ? await exportAppointments(tx, institutionId, email) : [],
      appointmentWaitlist: email ? await exportWaitlist(tx, institutionId, email) : [],
      citySubscriptions: email ? await exportCitySubscriptions(tx, institutionId, email) : [],
    };
  }

  /**
   * Ștergere la cererea cetățeanului: emailul, textul, adresa scrisă de el, pozele și
   * comentariile lui; susținerile, programările și urmele tehnice (coduri, emailuri trimise).
   * Sesizările rămân, anonime, pentru evidența instituției. Întoarce cheile pozelor de șters.
   */
  async eraseFor(
    tx: Tx,
    institutionId: string,
    who: Who,
  ): Promise<{ reports: number; supported: number; appointments: number; photoKeys: string[] }> {
    const { email } = who;
    const own = await tx
      .select({ id: reports.id })
      .from(reports)
      .where(and(eq(reports.institutionId, institutionId), ownedBy(who)));
    const ids = own.map((r) => r.id);
    let photoKeys: string[] = [];
    if (ids.length) {
      const removed = await tx
        .delete(attachments)
        .where(and(inArray(attachments.reportId, ids), eq(attachments.kind, 'citizen')))
        .returning({ key: attachments.storageKey });
      photoKeys = removed.map((r) => r.key);
      await tx
        .delete(reportNotes)
        .where(and(inArray(reportNotes.reportId, ids), isNull(reportNotes.authorUserId)));
      await tx
        .update(reports)
        .set({
          reporterEmail: null,
          reporterName: null,
          reporterPhone: null,
          description: null,
          addressText: null,
          // Nici contul de cetățean nu mai e legat de sesizare.
          citizenAccountId: null,
          personalDataRemovedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(reports.institutionId, institutionId), inArray(reports.id, ids)));
    }
    // Susțineri, coduri, emailuri trimise, programări, abonări: doar după email.
    if (!email) return { reports: ids.length, supported: 0, appointments: 0, photoKeys };
    const supported = await tx
      .delete(reportSupporters)
      .where(
        and(
          eq(reportSupporters.institutionId, institutionId),
          sql`lower(${reportSupporters.email}) = ${email}`,
        ),
      )
      .returning({ id: reportSupporters.id });
    await tx
      .delete(emailVerifications)
      .where(
        and(
          eq(emailVerifications.institutionId, institutionId),
          sql`lower(${emailVerifications.email}) = ${email}`,
        ),
      );
    await tx
      .delete(notifications)
      .where(
        and(
          eq(notifications.institutionId, institutionId),
          sql`lower(${notifications.recipient}) = ${email}`,
        ),
      );
    const appointments = await eraseAppointments(tx, institutionId, email);
    await eraseWaitlist(tx, institutionId, email);
    await eraseCitySubscriptions(tx, institutionId, email);
    return { reports: ids.length, supported: supported.length, appointments, photoKeys };
  }

  /** Pozele se șterg de pe disc după salvarea în bază (o eroare aici nu anulează ștergerea). */
  async deleteFiles(keys: string[]) {
    for (const key of keys) {
      try {
        await this.storage.delete(key);
      } catch (e) {
        this.logger.error(`Nu am putut șterge fișierul ${key}: ${(e as Error).message}`);
      }
    }
  }

  /**
   * Sesizările trimise fără ca emailul să fie confirmat în 72 de ore (și nevalidate de operator):
   * respinse automat, fără date personale (email, text, adresă scrisă, poză). Rămâne doar urma
   * anonimă în istoric. Întoarce câte au fost respinse.
   */
  async rejectUnconfirmed(institutionId: string, now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - UNCONFIRMED_HOURS * 3_600_000);
    const { ids, photoKeys } = await withTenant(this.db, institutionId, async (tx) => {
      const stale = await tx
        .select({ id: reports.id })
        .from(reports)
        .where(
          and(
            eq(reports.institutionId, institutionId),
            eq(reports.status, 'new'),
            isNull(reports.emailConfirmedAt),
            lt(reports.createdAt, cutoff),
          ),
        )
        .limit(BATCH)
        .for('update', { skipLocked: true });
      const ids = stale.map((r) => r.id);
      if (!ids.length) return { ids, photoKeys: [] as string[] };
      const removed = await tx
        .delete(attachments)
        .where(
          and(
            eq(attachments.institutionId, institutionId),
            inArray(attachments.reportId, ids),
            eq(attachments.kind, 'citizen'),
          ),
        )
        .returning({ key: attachments.storageKey });
      await tx
        .update(reports)
        .set({
          status: 'rejected',
          isPublic: false,
          reporterEmail: null,
          reporterName: null,
          reporterPhone: null,
          description: null,
          addressText: null,
          personalDataRemovedAt: now,
          updatedAt: now,
        })
        .where(and(eq(reports.institutionId, institutionId), inArray(reports.id, ids)));
      await tx.insert(reportStatusHistory).values(
        ids.map((reportId) => ({
          institutionId,
          reportId,
          fromStatus: 'new' as const,
          toStatus: 'rejected' as const,
          note: `Respinsă automat: emailul nu a fost confirmat în ${UNCONFIRMED_HOURS} de ore.`,
        })),
      );
      return { ids, photoKeys: removed.map((r) => r.key) };
    });
    await this.deleteFiles(photoKeys);
    return ids.length;
  }

  /**
   * Curățarea automată (rulată de lucrările periodice): emailurile cetățenilor după perioada
   * de păstrare de la închidere; codurile, emailurile trimise și sesiunile vechi.
   */
  async cleanup(institutionId: string, now = new Date()): Promise<number> {
    return withTenant(this.db, institutionId, async (tx) => {
      const { retentionMonths } = await this.settings(tx, institutionId);
      const cutoff = new Date(now);
      cutoff.setMonth(cutoff.getMonth() - retentionMonths);

      const old = await tx
        .select({ id: reports.id })
        .from(reports)
        .where(
          and(
            eq(reports.institutionId, institutionId),
            inArray(reports.status, [...FINAL_STATUSES]),
            lt(reports.updatedAt, cutoff),
            isNull(reports.personalDataRemovedAt),
          ),
        )
        .limit(BATCH);
      const ids = old.map((r) => r.id);
      if (ids.length) {
        await tx
          .update(reports)
          .set({
            reporterEmail: null,
            reporterName: null,
            reporterPhone: null,
            personalDataRemovedAt: now,
          })
          .where(and(eq(reports.institutionId, institutionId), inArray(reports.id, ids)));
        await tx
          .delete(reportSupporters)
          .where(
            and(
              eq(reportSupporters.institutionId, institutionId),
              inArray(reportSupporters.reportId, ids),
            ),
          );
      }
      const days = (n: number) => new Date(now.getTime() - n * 86_400_000);
      await tx
        .delete(emailVerifications)
        .where(
          and(
            eq(emailVerifications.institutionId, institutionId),
            lt(emailVerifications.createdAt, days(VERIFICATIONS_DAYS)),
          ),
        );
      await tx
        .delete(notifications)
        .where(
          and(
            eq(notifications.institutionId, institutionId),
            lt(notifications.createdAt, days(NOTIFICATIONS_DAYS)),
          ),
        );
      await tx
        .delete(sessions)
        .where(
          and(
            eq(sessions.institutionId, institutionId),
            or(
              lt(sessions.expiresAt, days(SESSIONS_DAYS)),
              and(isNotNull(sessions.revokedAt), lt(sessions.revokedAt, days(SESSIONS_DAYS))),
            ),
          ),
        );
      await tx
        .delete(demoRequests)
        .where(
          and(
            eq(demoRequests.institutionId, institutionId),
            lt(demoRequests.createdAt, days(DEMO_REQUESTS_DAYS)),
          ),
        );
      return ids.length;
    });
  }
}
