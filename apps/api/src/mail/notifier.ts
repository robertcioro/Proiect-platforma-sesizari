import { Inject, Injectable, Logger } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { and, asc, eq, gt, lte, sql } from 'drizzle-orm';
import { DB, MAILER } from '../tokens.js';
import { applyEmailColor } from './emails.js';
import type { MailMessage, Mailer } from './mailer.js';

const { notifications } = schema;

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

  async send(
    p: { institutionId: string; reportId: string | null; kind: string },
    message: MailMessage,
  ): Promise<boolean> {
    message = applyEmailColor(message, await this.brandColor(p.institutionId));
    const error = await this.deliver(message);
    const retry = error !== null && !NO_RETRY_KINDS.has(p.kind);
    try {
      await withTenant(this.db, p.institutionId, (tx) =>
        tx.insert(notifications).values({
          institutionId: p.institutionId,
          reportId: p.reportId,
          kind: p.kind,
          recipient: message.to,
          status: error ? 'failed' : 'sent',
          error,
          sentAt: error ? null : new Date(),
          // Conținutul se păstrează doar dacă trebuie retrimis (minimizarea datelor).
          subject: retry ? message.subject : null,
          bodyText: retry ? message.text : null,
          bodyHtml: retry ? message.html : null,
          nextAttemptAt: retry ? new Date(Date.now() + RETRY_DELAYS_MIN[0]! * 60_000) : null,
        }),
      );
    } catch (e) {
      this.logger.error(`Nu am putut înregistra notificarea: ${(e as Error).message}`);
    }
    return error === null;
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
