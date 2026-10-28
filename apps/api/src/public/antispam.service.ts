import { BadRequestException, HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { schema, type Tx } from '@sesizo/db';
import { and, count, eq, gt, sql } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import { ALTCHA, CONFIG } from '../tokens.js';
import type { AltchaGuard } from './altcha.js';

/**
 * Apărarea formularelor publice: verificarea anti-spam (ALTCHA, pe serverul nostru) și limita
 * de sesizări pe zi pentru o adresă de email.
 */
@Injectable()
export class AntiSpamService {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(ALTCHA) private readonly altcha: AltchaGuard,
  ) {}

  /** Verificarea anti-spam (ALTCHA); aruncă eroare clară dacă nu trece. */
  async requireHuman(altchaPayload: string | undefined): Promise<void> {
    if (!(await this.altcha.verify(altchaPayload))) {
      throw new BadRequestException({
        code: 'antispam_failed',
        message: 'Verificarea anti-spam nu a reușit. Reîncarcă pagina și încearcă din nou.',
      });
    }
  }

  /** Limita de sesizări pe zi pentru o adresă (inclusiv cele neconfirmate: protejează adresa). */
  async checkDailyReports(tx: Tx, institutionId: string, email: string) {
    const [today] = await tx
      .select({ n: count() })
      .from(schema.reports)
      .where(
        and(
          eq(schema.reports.institutionId, institutionId),
          eq(schema.reports.reporterEmail, email),
          gt(schema.reports.createdAt, sql`now() - interval '1 day'`),
        ),
      );
    if ((today?.n ?? 0) >= this.config.reportsPerEmailPerDay) {
      throw new HttpException(
        {
          code: 'daily_limit',
          message: 'Ai trimis deja multe sesizări azi. Încearcă din nou mâine.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
