import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { and, count, eq, gt, isNull, sql } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import { emailCodeMessage } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { ALTCHA, CONFIG, DB } from '../tokens.js';
import type { AltchaGuard } from './altcha.js';
import type { PublicInstitution } from './public.service.js';

const { emailVerifications } = schema;

const CODE_MINUTES = 15;
const TOKEN_MINUTES = 30;
const MAX_ATTEMPTS = 5;

const tooMany = (message: string) =>
  new HttpException({ code: 'daily_limit', message }, HttpStatus.TOO_MANY_REQUESTS);

@Injectable()
export class EmailVerificationService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(ALTCHA) private readonly altcha: AltchaGuard,
    private readonly notifier: Notifier,
  ) {}

  private codeHash(id: string, code: string): string {
    return createHmac('sha256', this.config.emailCodeKey).update(`${id}:${code}`).digest('hex');
  }

  /** Verificarea anti-spam (ALTCHA); aruncă eroare clară dacă nu trece. */
  async requireHuman(altchaPayload: string | undefined): Promise<void> {
    if (!(await this.altcha.verify(altchaPayload))) {
      throw new BadRequestException({
        code: 'antispam_failed',
        message: 'Verificarea anti-spam nu a reușit. Reîncarcă pagina și încearcă din nou.',
      });
    }
  }

  /** Pasul 1: trimite un cod de 6 cifre pe email (după verificarea anti-spam). */
  async start(inst: PublicInstitution, email: string, altchaPayload: string | undefined) {
    await this.requireHuman(altchaPayload);
    const normalized = email.trim().toLowerCase();

    const verificationId = await withTenant(this.db, inst.institutionId, async (tx) => {
      const [recent] = await tx
        .select({ n: count() })
        .from(emailVerifications)
        .where(
          and(
            eq(emailVerifications.institutionId, inst.institutionId),
            eq(emailVerifications.email, normalized),
            gt(emailVerifications.createdAt, sql`now() - interval '1 day'`),
          ),
        );
      if ((recent?.n ?? 0) >= this.config.emailVerificationsPerDay) {
        throw tooMany('Prea multe coduri cerute azi pentru această adresă. Încearcă mâine.');
      }
      const [row] = await tx
        .insert(emailVerifications)
        .values({
          institutionId: inst.institutionId,
          email: normalized,
          codeHash: 'temporar',
          expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000),
        })
        .returning({ id: emailVerifications.id });
      return row!.id;
    });

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await withTenant(this.db, inst.institutionId, (tx) =>
      tx
        .update(emailVerifications)
        .set({ codeHash: this.codeHash(verificationId, code) })
        .where(eq(emailVerifications.id, verificationId)),
    );

    const sent = await this.notifier.send(
      { institutionId: inst.institutionId, reportId: null, kind: 'email_code' },
      emailCodeMessage({
        to: normalized,
        code,
        institution: inst.name,
        product: this.config.productName,
      }),
    );
    if (!sent) {
      throw new HttpException(
        {
          code: 'email_failed',
          message: 'Nu am putut trimite emailul. Încearcă din nou peste câteva minute.',
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return { verificationId };
  }

  /** Pasul 2: codul corect → token de unică folosință pentru trimiterea sesizării. */
  async confirm(inst: PublicInstitution, verificationId: string, code: string) {
    const outcome = await withTenant(this.db, inst.institutionId, async (tx) => {
      const [v] = await tx
        .select()
        .from(emailVerifications)
        .where(
          and(
            eq(emailVerifications.id, verificationId),
            eq(emailVerifications.institutionId, inst.institutionId),
          ),
        )
        .for('update');
      if (!v) return { kind: 'not_found' as const };
      if (v.tokenHash || v.expiresAt.getTime() < Date.now() || v.attempts >= MAX_ATTEMPTS) {
        return { kind: 'expired' as const };
      }
      const expected = Buffer.from(v.codeHash, 'hex');
      const given = Buffer.from(this.codeHash(v.id, code), 'hex');
      if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
        const attempts = v.attempts + 1;
        await tx
          .update(emailVerifications)
          .set({ attempts })
          .where(eq(emailVerifications.id, v.id));
        return { kind: 'wrong' as const, attemptsLeft: Math.max(0, MAX_ATTEMPTS - attempts) };
      }
      const token = randomBytes(32).toString('base64url');
      await tx
        .update(emailVerifications)
        .set({
          tokenHash: sha256(token),
          tokenExpiresAt: new Date(Date.now() + TOKEN_MINUTES * 60_000),
        })
        .where(eq(emailVerifications.id, v.id));
      return { kind: 'ok' as const, token };
    });

    switch (outcome.kind) {
      case 'not_found':
        throw new NotFoundException({ code: 'not_found', message: 'Codul nu a fost găsit.' });
      case 'expired':
        throw new BadRequestException({
          code: 'code_expired',
          message: 'Codul a expirat sau au fost prea multe încercări. Cere un cod nou.',
        });
      case 'wrong':
        throw new BadRequestException({
          code: 'invalid_code',
          message: 'Cod incorect.',
          attemptsLeft: outcome.attemptsLeft,
        });
      case 'ok':
        return { emailToken: outcome.token };
    }
  }

  /**
   * La trimiterea sesizării (sau la susținerea uneia existente): consumă token-ul
   * (o singură dată) și întoarce emailul verificat. Pentru o sesizare nouă verifică
   * și limita de sesizări pe zi pentru această adresă.
   */
  async consume(
    tx: Tx,
    institutionId: string,
    token: string,
    purpose: 'report' | 'support' = 'report',
  ): Promise<string> {
    const [v] = await tx
      .select({ id: emailVerifications.id, email: emailVerifications.email })
      .from(emailVerifications)
      .where(
        and(
          eq(emailVerifications.institutionId, institutionId),
          eq(emailVerifications.tokenHash, sha256(token)),
          isNull(emailVerifications.usedAt),
          gt(emailVerifications.tokenExpiresAt, sql`now()`),
        ),
      )
      .for('update');
    if (!v) {
      throw new BadRequestException({
        code: 'email_not_verified',
        message: 'Confirmarea emailului a expirat. Confirmă din nou adresa de email.',
      });
    }
    if (purpose === 'report') await this.checkDailyReports(tx, institutionId, v.email);
    await tx
      .update(emailVerifications)
      .set({ usedAt: new Date() })
      .where(eq(emailVerifications.id, v.id));
    return v.email;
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
      throw tooMany('Ai trimis deja multe sesizări azi. Încearcă din nou mâine.');
    }
  }
}

function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}
