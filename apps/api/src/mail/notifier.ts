import { Inject, Injectable, Logger } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { DB, MAILER } from '../tokens.js';
import type { MailMessage, Mailer } from './mailer.js';

/**
 * Trimite un email și înregistrează rezultatul (trimis / eșuat) în tabela „notifications”.
 * Nu aruncă niciodată: o problemă la email nu trebuie să blocheze lucrul operatorului
 * sau trimiterea sesizării. (Retrimiterea automată a celor eșuate: job de fundal, mai târziu.)
 */
@Injectable()
export class Notifier {
  private readonly logger = new Logger('Notifier');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(MAILER) private readonly mailer: Mailer,
  ) {}

  async send(
    p: { institutionId: string; reportId: string | null; kind: string },
    message: MailMessage,
  ): Promise<boolean> {
    let error: string | null = null;
    try {
      await this.mailer.send(message);
    } catch (e) {
      error = e instanceof Error ? e.message.slice(0, 500) : 'eroare necunoscută';
      this.logger.warn(`Email eșuat (${p.kind}): ${error}`);
    }
    try {
      await withTenant(this.db, p.institutionId, (tx) =>
        tx.insert(schema.notifications).values({
          institutionId: p.institutionId,
          reportId: p.reportId,
          kind: p.kind,
          recipient: message.to,
          status: error ? 'failed' : 'sent',
          error,
        }),
      );
    } catch (e) {
      this.logger.error(`Nu am putut înregistra notificarea: ${(e as Error).message}`);
    }
    return error === null;
  }
}
