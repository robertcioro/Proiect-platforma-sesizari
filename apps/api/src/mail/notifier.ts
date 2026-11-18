import { Inject, Injectable, Logger } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { and, asc, count, eq, gt, lte, ne, sql } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import { CONFIG, DB, MAILER } from '../tokens.js';
import { applyEmailColor, messageLimitAlert } from './emails.js';
import type { MailMessage, Mailer } from './mailer.js';

const { notifications } = schema;

export type NotificationCategory = 'transactional' | 'informative';

export interface SendOptions {
  institutionId: string;
  reportId: string | null;
  kind: string;
  /** Tranzacțional (implicit) sau informativ (anunțuri, memento-uri). */
  category?: NotificationCategory;
  /** Același mesaj nu pleacă de două ori (ex. „appointment:<id>:reminder24”). */
  dedupeKey?: string;
}

/** Alerta către admini la depășirea limitei (nu intră ea însăși în limită). */
export const LIMIT_ALERT_KIND = 'message_limit_alert';

/** Retrimiteri: după 5, 15, 60, 240 de minute; apoi se renunță (rămâne „eșuat” în jurnal). */
const RETRY_DELAYS_MIN = [5, 15, 60, 240];
export const MAX_ATTEMPTS = RETRY_DELAYS_MIN.length + 1;
/**
 * Nu se retrimit (și nu li se păstrează conținutul): codurile de confirmare și linkurile
 * „Sesizările mele” expiră repede și dau acces la date.
 */
// Linkurile scurte (intrare, parolă nouă) nu se păstrează în bază pentru retrimitere.
const NO_RETRY_KINDS = new Set(['email_code', 'my_reports_link', 'citizen_login', 'citizen_reset']);

/**
 * Trimite un email și înregistrează rezultatul (trimis / eșuat) în tabela „notifications”.
 * Nu aruncă niciodată: o problemă la email nu trebuie să blocheze lucrul operatorului
 * sau trimiterea sesizării. Emailurile eșuate se retrimit automat (vezi retryFailed).
 */
@Injectable()
export class Notifier {
  private readonly logger = new Logger('Notifier');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  private async deliver(message: MailMessage): Promise<string | null> {
    try {
      await this.mailer.send(message);
      return null;
    } catch (e) {
      const error = e instanceof Error ? e.message.slice(0, 500) : 'eroare necunoscută';
      this.logger.warn(`Email eșuat: ${error}`);
      return error;
    }
  }

  /** Un mesaj cu această cheie a fost deja trimis (sau e pe drum)? */
  async wasSent(institutionId: string, dedupeKey: string): Promise<boolean> {
    const [row] = await withTenant(this.db, institutionId, (tx) =>
      tx
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          and(
            eq(notifications.institutionId, institutionId),
            eq(notifications.dedupeKey, dedupeKey),
          ),
        )
        .limit(1),
    );
    return Boolean(row);
  }

  /**
   * Trimite un email. Cu `dedupeKey`, același mesaj nu pleacă de două ori (rândul se rezervă
   * înainte de trimitere). Peste limita pe oră a instituției, emailul nu pleacă, iar adminii
   * primesc o alertă (o dată pe oră). Întoarce true dacă a plecat (sau plecase deja).
   */
  async send(p: SendOptions, message: MailMessage): Promise<boolean> {
    const category = p.category ?? 'transactional';
    let reservedId: string | null = null;
    if (p.dedupeKey) {
      try {
        const [row] = await withTenant(this.db, p.institutionId, (tx) =>
          tx
            .insert(notifications)
            .values({
              institutionId: p.institutionId,
              reportId: p.reportId,
              kind: p.kind,
              category,
              recipient: message.to,
              status: 'queued',
              dedupeKey: p.dedupeKey,
            })
            .onConflictDoNothing()
            .returning({ id: notifications.id }),
        );
        // Există deja: mesajul a plecat (sau pleacă acum) din altă parte.
        if (!row) return true;
        reservedId = row.id;
      } catch (e) {
        this.logger.error(`Nu am putut rezerva mesajul: ${(e as Error).message}`);
        return false;
      }
    }

    if (p.kind !== LIMIT_ALERT_KIND && (await this.overLimit(p.institutionId, reservedId))) {
      await this.record(p, category, message, reservedId, 'rate_limited', false);
      void this.alertLimit(p.institutionId).catch((e: Error) =>
        this.logger.error(`Alerta de limită nu a plecat: ${e.message}`),
      );
      return false;
    }

    message = applyEmailColor(message, await this.brandColor(p.institutionId));
    const error = await this.deliver(message);
    const retry = error !== null && !NO_RETRY_KINDS.has(p.kind);
    await this.record(p, category, message, reservedId, error, retry);
    return error === null;
  }

  /** Înregistrează rezultatul (rândul rezervat se actualizează; altfel se adaugă unul nou). */
  private async record(
    p: SendOptions,
    category: NotificationCategory,
    message: MailMessage,
    reservedId: string | null,
    error: string | null,
    retry: boolean,
  ) {
    const values = {
      status: error ? ('failed' as const) : ('sent' as const),
      error,
      sentAt: error ? null : new Date(),
      // Conținutul se păstrează doar dacă trebuie retrimis (minimizarea datelor).
      subject: retry ? message.subject : null,
      bodyText: retry ? message.text : null,
      bodyHtml: retry ? message.html : null,
      nextAttemptAt: retry ? new Date(Date.now() + RETRY_DELAYS_MIN[0]! * 60_000) : null,
    };
    try {
      await withTenant(this.db, p.institutionId, (tx) =>
        reservedId
          ? tx.update(notifications).set(values).where(eq(notifications.id, reservedId))
          : tx.insert(notifications).values({
              institutionId: p.institutionId,
              reportId: p.reportId,
              kind: p.kind,
              category,
              recipient: message.to,
              ...values,
            }),
      );
    } catch (e) {
      this.logger.error(`Nu am putut înregistra notificarea: ${(e as Error).message}`);
    }
  }

  /** Instituția a trimis deja prea multe emailuri în ultima oră? (protecție la abuz sau erori) */
  private async overLimit(institutionId: string, exceptId: string | null): Promise<boolean> {
    const [row] = await withTenant(this.db, institutionId, (tx) =>
      tx
        .select({ n: count() })
        .from(notifications)
        .where(
          and(
            eq(notifications.institutionId, institutionId),
            gt(notifications.createdAt, sql`now() - interval '1 hour'`),
            ne(notifications.kind, LIMIT_ALERT_KIND),
            ...(exceptId ? [ne(notifications.id, exceptId)] : []),
          ),
        ),
    );
    return (row?.n ?? 0) >= this.config.messagesPerInstitutionPerHour;
  }

  /** Alerta pentru adminii instituției: o singură dată pe oră (cheie de unicitate pe oră). */
  private async alertLimit(institutionId: string) {
    const hour = new Date().toISOString().slice(0, 13);
    const admins = await withTenant(this.db, institutionId, (tx) =>
      tx
        .select({ id: schema.users.id, email: schema.users.email, name: schema.users.name })
        .from(schema.users)
        .where(
          and(
            eq(schema.users.institutionId, institutionId),
            eq(schema.users.role, 'admin'),
            eq(schema.users.isActive, true),
            eq(schema.users.isSupport, false),
          ),
        ),
    );
    for (const a of admins) {
      await this.send(
        {
          institutionId,
          reportId: null,
          kind: LIMIT_ALERT_KIND,
          dedupeKey: `${LIMIT_ALERT_KIND}:${hour}:${a.id}`,
        },
        messageLimitAlert({
          to: a.email,
          name: a.name,
          limit: this.config.messagesPerInstitutionPerHour,
          product: this.config.productName,
        }),
      );
    }
  }

  /** Culoarea principală a instituției (pentru butonul din email), dacă a ales una. */
  private async brandColor(institutionId: string): Promise<string | undefined> {
    try {
      const [row] = await withTenant(this.db, institutionId, (tx) =>
        tx
          .select({ branding: schema.institutions.branding })
          .from(schema.institutions)
          .where(eq(schema.institutions.id, institutionId)),
      );
      return (row?.branding as { actionColor?: string } | undefined)?.actionColor;
    } catch {
      return undefined; // emailul pleacă oricum, cu culoarea implicită
    }
  }

  /** Retrimite emailurile eșuate, pentru o instituție. Întoarce câte au plecat. */
  async retryFailed(institutionId: string, limit = 50): Promise<number> {
    const due = await withTenant(this.db, institutionId, (tx) =>
      tx
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.institutionId, institutionId),
            eq(notifications.status, 'failed'),
            lte(notifications.nextAttemptAt, sql`now()`),
            gt(notifications.createdAt, sql`now() - interval '2 days'`),
          ),
        )
        .orderBy(asc(notifications.nextAttemptAt))
        .limit(limit),
    );

    let sent = 0;
    for (const n of due) {
      if (!n.subject || !n.bodyText || !n.bodyHtml) continue;
      const error = await this.deliver({
        to: n.recipient,
        subject: n.subject,
        text: n.bodyText,
        html: n.bodyHtml,
      });
      const attempts = n.attempts + 1;
      const giveUp = error !== null && attempts >= MAX_ATTEMPTS;
      await withTenant(this.db, institutionId, (tx) =>
        tx
          .update(notifications)
          .set(
            error === null
              ? {
                  status: 'sent',
                  error: null,
                  attempts,
                  sentAt: new Date(),
                  nextAttemptAt: null,
                  subject: null,
                  bodyText: null,
                  bodyHtml: null,
                }
              : {
                  error,
                  attempts,
                  nextAttemptAt: giveUp
                    ? null
                    : new Date(Date.now() + RETRY_DELAYS_MIN[attempts - 1]! * 60_000),
                  // După ultima încercare, conținutul se șterge (rămâne doar înregistrarea eșecului).
                  ...(giveUp ? { subject: null, bodyText: null, bodyHtml: null } : {}),
                },
          )
          .where(eq(notifications.id, n.id)),
      );
      if (error === null) sent += 1;
    }
    return sent;
  }
}
