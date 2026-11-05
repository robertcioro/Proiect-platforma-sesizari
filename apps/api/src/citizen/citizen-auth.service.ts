import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import {
  hashPassword,
  schema,
  verifyAgainstDummy,
  verifyPassword,
  withTenant,
  type CitizenTokenPurpose,
  type Db,
  type Tx,
} from '@sesizo/db';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { and, count, eq, gt, isNull, lt, ne, sql } from 'drizzle-orm';
import { writeAudit } from '../audit.js';
import type { RequestMeta } from '../auth/auth.service.js';
import { hashToken, newSessionToken } from '../auth/crypto.js';
import { checkPassword } from '../auth/password-policy.js';
import type { AppConfig } from '../config.js';
import {
  citizenAccountDeletedMessage,
  citizenAlreadyRegisteredMessage,
  citizenDeletionWarningMessage,
  citizenLoginLinkMessage,
  citizenPasswordChangedMessage,
  citizenResetMessage,
  citizenVerifyMessage,
} from '../mail/emails.js';
import type { MailMessage } from '../mail/mailer.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB } from '../tokens.js';

const { citizenAccounts, citizenSessions, citizenTokens, notifications } = schema;

/** Contul nefolosit atâtea luni se șterge (cu email de avertizare cu o lună înainte). */
export const CITIZEN_INACTIVE_MONTHS = 24;
/** Contul neconfirmat în atâtea zile se șterge (nimeni n-a dovedit că adresa e a lui). */
export const CITIZEN_UNVERIFIED_DAYS = 7;
const P = PLATFORM_INSTITUTION_ID;

/** Parola cetățenilor: aceleași reguli ca la personal, dar de la 10 caractere. */
export const CITIZEN_PASSWORD_MIN_LENGTH = 10;
/** Sesiunea cetățeanului: 30 de zile (fără 2FA; contul are doar datele lui). */
export const CITIZEN_SESSION_DAYS = 30;
/** Cât sunt valabile linkurile din email. */
export const CITIZEN_LINK_MINUTES: Record<CitizenTokenPurpose, number> = {
  verify: 24 * 60,
  reset: 60,
  login: 15,
};
/** Câte linkuri de același fel primește un cont într-o oră. */
export const CITIZEN_LINKS_PER_HOUR = 3;
const MAX_FAILED_LOGINS = 5;
// Ultima vizită se notează cel mult o dată la 5 minute (nu la fiecare cerere).
const TOUCH_MS = 5 * 60_000;

const INVALID_CREDENTIALS = {
  code: 'invalid_credentials',
  message: 'Email sau parolă incorecte, sau contul este blocat temporar după prea multe încercări.',
};
const LINK_EXPIRED = {
  code: 'link_expired',
  message: 'Linkul nu mai este valabil. Cere unul nou.',
};

export interface CitizenContext {
  sessionId: string;
  accountId: string;
}

export interface IssuedCitizenSession {
  token: string;
  expiresAt: Date;
}

const LINK_PATH: Record<CitizenTokenPurpose, string> = {
  verify: 'confirmare',
  reset: 'parola-noua',
  login: 'intrare',
};

/**
 * Contul de cetățean: creare cu confirmare pe email, intrare cu parolă sau cu link pe email,
 * „Am uitat parola”. Totul în contextul „Platformă” (contul trece peste mai multe primării).
 * Răspunsurile nu dezvăluie dacă o adresă are cont: emailurile pleacă în fundal.
 */
@Injectable()
export class CitizenAuthService {
  private readonly logger = new Logger(CitizenAuthService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifier: Notifier,
  ) {}

  private tx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withTenant(this.db, P, fn);
  }

  // ---------- Cont nou ----------

  async register(rawName: string, rawEmail: string, password: string): Promise<void> {
    const name = rawName.trim();
    const email = rawEmail.trim().toLowerCase();
    this.requireGoodPassword(password, email, name);
    // Parola se calculează mereu (și pentru adrese cu cont), ca durata să nu dezvăluie nimic.
    const passwordHash = await hashPassword(password);

    const outcome = await this.tx(async (tx) => {
      const [existing] = await tx
        .select()
        .from(citizenAccounts)
        .where(sql`lower(${citizenAccounts.email}) = ${email}`);
      if (existing?.emailVerifiedAt) return { kind: 'exists' as const, account: existing };
      if (existing) {
        // Neconfirmat: nimeni n-a dovedit că adresa e a lui, deci ultima încercare câștigă.
        await tx
          .update(citizenAccounts)
          .set({ name, passwordHash, updatedAt: new Date() })
          .where(eq(citizenAccounts.id, existing.id));
        return { kind: 'pending' as const, account: { ...existing, name } };
      }
      const [created] = await tx
        .insert(citizenAccounts)
        .values({ institutionId: P, email, name, passwordHash })
        .returning();
      return { kind: 'pending' as const, account: created! };
    });

    const { account } = outcome;
    this.background(async () => {
      if (outcome.kind === 'exists') {
        if (await this.sentRecently(account.email, 'citizen_already_registered')) return;
        await this.mail(
          'citizen_already_registered',
          citizenAlreadyRegisteredMessage({
            to: account.email,
            name: account.name,
            loginUrl: `${this.config.publicBaseUrl}/cont/intra`,
            product: this.config.productName,
          }),
        );
        return;
      }
      await this.sendLink(account, 'verify');
    });
  }

  /** Clicul din emailul de confirmare: contul devine activ, se leagă sesizările vechi, intră. */
  async verify(token: string, meta: RequestMeta): Promise<IssuedCitizenSession> {
    return this.tx(async (tx) => {
      const accountId = await this.consume(tx, token, 'verify');
      await tx
        .update(citizenAccounts)
        .set({ emailVerifiedAt: sql`coalesce(${citizenAccounts.emailVerifiedAt}, now())` })
        .where(eq(citizenAccounts.id, accountId));
      await tx.execute(sql`select citizen_link_reports(${accountId})`);
      await writeAudit(tx, {
        institutionId: P,
        action: 'citizen.account_verified',
        entityType: 'citizen_account',
        entityId: accountId,
        ipAddress: meta.ip ?? null,
      });
      return this.createSession(tx, accountId, meta);
    });
  }

  // ---------- Intrare ----------

  async login(rawEmail: string, password: string, meta: RequestMeta) {
    const email = rawEmail.trim().toLowerCase();
    const [account] = await this.tx((tx) =>
      tx
        .select()
        .from(citizenAccounts)
        .where(sql`lower(${citizenAccounts.email}) = ${email}`),
    );
    if (!account) {
      await verifyAgainstDummy(password);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    // Parola se verifică mereu (și la conturi blocate): durata nu dezvăluie starea contului.
    const ok = await verifyPassword(account.passwordHash, password);
    const locked = account.lockedUntil !== null && account.lockedUntil > new Date();
    if (!ok || locked) {
      if (!locked) await this.registerFailure(account.id);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    if (!account.emailVerifiedAt) {
      // Parola e corectă (deci e chiar persoana): îi retrimitem linkul de confirmare.
      this.background(() => this.sendLink(account, 'verify'));
      throw new ForbiddenException({
        code: 'email_not_verified',
        message: 'Contul nu este încă confirmat. Ți-am trimis din nou linkul de confirmare.',
      });
    }
    return this.tx((tx) => this.createSession(tx, account.id, meta));
  }

  /** „Trimite-mi un link de intrare”: doar conturilor confirmate, cel mult 3 pe oră. */
  requestLoginLink(rawEmail: string): void {
    const email = rawEmail.trim().toLowerCase();
    this.background(async () => {
      const account = await this.findByEmail(email);
      if (account?.emailVerifiedAt) await this.sendLink(account, 'login');
    });
  }

  async loginWithLink(token: string, meta: RequestMeta): Promise<IssuedCitizenSession> {
    return this.tx(async (tx) => {
      const accountId = await this.consume(tx, token, 'login');
      return this.createSession(tx, accountId, meta);
    });
  }

  // ---------- Am uitat parola ----------

  requestReset(rawEmail: string): void {
    const email = rawEmail.trim().toLowerCase();
    this.background(async () => {
      const account = await this.findByEmail(email);
      if (account) await this.sendLink(account, 'reset');
    });
  }

  /** Parola nouă din link: închide toate sesiunile vechi, apoi intră. Confirmă și emailul. */
  async resetPassword(token: string, password: string, meta: RequestMeta) {
    const tokenHash = hashToken(token);
    const [pending] = await this.tx((tx) =>
      tx
        .select({ name: citizenAccounts.name, email: citizenAccounts.email })
        .from(citizenTokens)
        .innerJoin(citizenAccounts, eq(citizenAccounts.id, citizenTokens.accountId))
        .where(
          and(
            eq(citizenTokens.tokenHash, tokenHash),
            eq(citizenTokens.purpose, 'reset'),
            isNull(citizenTokens.usedAt),
            gt(citizenTokens.expiresAt, new Date()),
          ),
        ),
    );
    if (!pending) throw new BadRequestException(LINK_EXPIRED);
    this.requireGoodPassword(password, pending.email, pending.name);
    const passwordHash = await hashPassword(password);

    const issued = await this.tx(async (tx) => {
      const accountId = await this.consume(tx, token, 'reset');
      await tx
        .update(citizenAccounts)
        .set({
          passwordHash,
          failedLoginCount: 0,
          lockedUntil: null,
          emailVerifiedAt: sql`coalesce(${citizenAccounts.emailVerifiedAt}, now())`,
          updatedAt: new Date(),
        })
        .where(eq(citizenAccounts.id, accountId));
      await this.revokeSessions(tx, accountId);
      // Celelalte linkuri de parolă nouă sau de intrare nu mai sunt bune.
      await tx
        .update(citizenTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(citizenTokens.accountId, accountId), isNull(citizenTokens.usedAt)));
      await tx.execute(sql`select citizen_link_reports(${accountId})`);
      await writeAudit(tx, {
        institutionId: P,
        action: 'citizen.password_reset',
        entityType: 'citizen_account',
        entityId: accountId,
        ipAddress: meta.ip ?? null,
      });
      return this.createSession(tx, accountId, meta);
    });
    this.background(() =>
      this.mail(
        'citizen_password_changed',
        citizenPasswordChangedMessage({
          to: pending.email,
          name: pending.name,
          product: this.config.productName,
        }),
      ),
    );
    return issued;
  }

  // ---------- În cont ----------

  async resolveSession(token: string): Promise<CitizenContext | null> {
    const tokenHash = hashToken(token);
    return this.tx(async (tx) => {
      const [row] = await tx
        .select({
          sessionId: citizenSessions.id,
          accountId: citizenSessions.accountId,
          lastSeenAt: citizenSessions.lastSeenAt,
        })
        .from(citizenSessions)
        .innerJoin(citizenAccounts, eq(citizenAccounts.id, citizenSessions.accountId))
        .where(
          and(
            eq(citizenSessions.tokenHash, tokenHash),
            isNull(citizenSessions.revokedAt),
            gt(citizenSessions.expiresAt, new Date()),
            sql`${citizenAccounts.emailVerifiedAt} IS NOT NULL`,
          ),
        );
      if (!row) return null;
      if (Date.now() - row.lastSeenAt.getTime() > TOUCH_MS) {
        await tx
          .update(citizenSessions)
          .set({ lastSeenAt: new Date() })
          .where(eq(citizenSessions.id, row.sessionId));
        await tx
          .update(citizenAccounts)
          .set({ lastActiveAt: new Date(), deletionWarnedAt: null })
          .where(eq(citizenAccounts.id, row.accountId));
      }
      return { sessionId: row.sessionId, accountId: row.accountId };
    });
  }

  /** Contul din cookie (opțional, ex. la trimiterea unei sesizări); null = nu e în cont. */
  async optionalAccount(token: unknown): Promise<{ id: string; email: string } | null> {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const ctx = await this.resolveSession(token);
    if (!ctx) return null;
    const [a] = await this.tx((tx) =>
      tx
        .select({ id: citizenAccounts.id, email: citizenAccounts.email })
        .from(citizenAccounts)
        .where(eq(citizenAccounts.id, ctx.accountId)),
    );
    return a ?? null;
  }

  /**
   * După confirmarea unei sesizări sau susțineri fără cont: dacă adresa are un cont confirmat,
   * sesizarea apare și în cont. Nu aruncă niciodată (nu blochează confirmarea).
   */
  linkByEmail(rawEmail: string): void {
    const email = rawEmail.trim().toLowerCase();
    this.background(async () => {
      const account = await this.findByEmail(email);
      if (account?.emailVerifiedAt) {
        await this.db.execute(sql`select citizen_link_reports(${account.id})`);
      }
    });
  }

  async logout(ctx: CitizenContext): Promise<void> {
    await this.tx((tx) =>
      tx
        .update(citizenSessions)
        .set({ revokedAt: new Date() })
        .where(eq(citizenSessions.id, ctx.sessionId)),
    );
  }

  async me(ctx: CitizenContext) {
    const [a] = await this.tx((tx) =>
      tx
        .select({
          name: citizenAccounts.name,
          email: citizenAccounts.email,
          createdAt: citizenAccounts.createdAt,
        })
        .from(citizenAccounts)
        .where(eq(citizenAccounts.id, ctx.accountId)),
    );
    if (!a)
      throw new UnauthorizedException({ code: 'session_expired', message: 'Sesiunea a expirat.' });
    return { name: a.name, email: a.email, createdAt: a.createdAt.toISOString() };
  }

  async updateName(ctx: CitizenContext, rawName: string): Promise<void> {
    await this.tx((tx) =>
      tx
        .update(citizenAccounts)
        .set({ name: rawName.trim(), updatedAt: new Date() })
        .where(eq(citizenAccounts.id, ctx.accountId)),
    );
  }

  /** Schimbarea parolei din cont: cu parola actuală; celelalte sesiuni se închid. */
  async changePassword(ctx: CitizenContext, current: string, next: string, meta: RequestMeta) {
    const [a] = await this.tx((tx) =>
      tx.select().from(citizenAccounts).where(eq(citizenAccounts.id, ctx.accountId)),
    );
    if (!a || !(await verifyPassword(a.passwordHash, current))) {
      throw new BadRequestException({
        code: 'wrong_password',
        message: 'Parola actuală nu este corectă.',
      });
    }
    this.requireGoodPassword(next, a.email, a.name);
    const passwordHash = await hashPassword(next);
    await this.tx(async (tx) => {
      await tx
        .update(citizenAccounts)
        .set({ passwordHash, updatedAt: new Date() })
        .where(eq(citizenAccounts.id, a.id));
      await tx
        .update(citizenSessions)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(citizenSessions.accountId, a.id),
            ne(citizenSessions.id, ctx.sessionId),
            isNull(citizenSessions.revokedAt),
          ),
        );
      await writeAudit(tx, {
        institutionId: P,
        action: 'citizen.password_changed',
        entityType: 'citizen_account',
        entityId: a.id,
        ipAddress: meta.ip ?? null,
      });
    });
    this.background(() =>
      this.mail(
        'citizen_password_changed',
        citizenPasswordChangedMessage({
          to: a.email,
          name: a.name,
          product: this.config.productName,
        }),
      ),
    );
  }

  /** Ștergerea contului, la cererea omului (cu parola). Sesizările rămân la primării. */
  async deleteAccount(ctx: CitizenContext, password: string, meta: RequestMeta) {
    const [a] = await this.tx((tx) =>
      tx.select().from(citizenAccounts).where(eq(citizenAccounts.id, ctx.accountId)),
    );
    if (!a || !(await verifyPassword(a.passwordHash, password))) {
      throw new BadRequestException({
        code: 'wrong_password',
        message: 'Parola nu este corectă.',
      });
    }
    await this.tx(async (tx) => {
      await tx.delete(citizenAccounts).where(eq(citizenAccounts.id, a.id));
      await writeAudit(tx, {
        institutionId: P,
        action: 'citizen.account_deleted',
        entityType: 'citizen_account',
        entityId: a.id,
        metadata: { reason: 'request' },
        ipAddress: meta.ip ?? null,
      });
    });
    this.background(() =>
      this.mail(
        'citizen_account_deleted',
        citizenAccountDeletedMessage({
          to: a.email,
          name: a.name,
          product: this.config.productName,
        }),
      ),
    );
  }

  /** Datele contului, pentru „Descarcă datele mele”. */
  async exportAccount(ctx: CitizenContext) {
    const [a] = await this.tx((tx) =>
      tx
        .select({
          name: citizenAccounts.name,
          email: citizenAccounts.email,
          createdAt: citizenAccounts.createdAt,
          emailVerifiedAt: citizenAccounts.emailVerifiedAt,
          lastLoginAt: citizenAccounts.lastLoginAt,
        })
        .from(citizenAccounts)
        .where(eq(citizenAccounts.id, ctx.accountId)),
    );
    return a!;
  }

  /**
   * Păstrarea datelor (lucrările automate): conturile neconfirmate după 7 zile; conturile
   * nefolosite de 2 ani, după un email de avertizare trimis cu o lună înainte.
   */
  async cleanupAccounts(now = new Date()): Promise<{ warned: number; deleted: number }> {
    const inactiveBefore = new Date(now);
    inactiveBefore.setMonth(inactiveBefore.getMonth() - CITIZEN_INACTIVE_MONTHS);
    const warnBefore = new Date(inactiveBefore.getTime() + 30 * 86_400_000);
    const warnedBefore = new Date(now.getTime() - 25 * 86_400_000);
    const { toWarn, deleted } = await this.tx(async (tx) => {
      const unverified = await tx
        .delete(citizenAccounts)
        .where(
          and(
            isNull(citizenAccounts.emailVerifiedAt),
            lt(
              citizenAccounts.createdAt,
              new Date(now.getTime() - CITIZEN_UNVERIFIED_DAYS * 86_400_000),
            ),
          ),
        )
        .returning({ id: citizenAccounts.id });
      const inactive = await tx
        .delete(citizenAccounts)
        .where(
          and(
            lt(citizenAccounts.lastActiveAt, inactiveBefore),
            lt(citizenAccounts.deletionWarnedAt, warnedBefore),
          ),
        )
        .returning({
          id: citizenAccounts.id,
          email: citizenAccounts.email,
          name: citizenAccounts.name,
        });
      for (const d of inactive) {
        await writeAudit(tx, {
          institutionId: P,
          action: 'citizen.account_deleted',
          entityType: 'citizen_account',
          entityId: d.id,
          metadata: { reason: 'inactive' },
        });
      }
      const toWarn = await tx
        .update(citizenAccounts)
        .set({ deletionWarnedAt: now })
        .where(
          and(
            sql`${citizenAccounts.emailVerifiedAt} IS NOT NULL`,
            lt(citizenAccounts.lastActiveAt, warnBefore),
            isNull(citizenAccounts.deletionWarnedAt),
          ),
        )
        .returning({ email: citizenAccounts.email, name: citizenAccounts.name });
      return { toWarn, deleted: [...unverified, ...inactive] };
    });
    for (const w of toWarn) {
      await this.mail(
        'citizen_deletion_warning',
        citizenDeletionWarningMessage({
          to: w.email,
          name: w.name,
          loginUrl: `${this.config.publicBaseUrl}/cont/intra`,
          deleteOn: new Date(now.getTime() + 30 * 86_400_000),
          product: this.config.productName,
        }),
      );
    }
    return { warned: toWarn.length, deleted: deleted.length };
  }

  // ---------- Ajutătoare ----------

  private requireGoodPassword(password: string, email: string, name: string) {
    const problem = checkPassword(
      password,
      { email, name, product: this.config.productName },
      CITIZEN_PASSWORD_MIN_LENGTH,
    );
    if (problem) {
      throw new BadRequestException({
        code: 'weak_password',
        problem,
        message: 'Parola nu respectă regulile.',
      });
    }
  }

  private async findByEmail(email: string) {
    const [a] = await this.tx((tx) =>
      tx
        .select()
        .from(citizenAccounts)
        .where(sql`lower(${citizenAccounts.email}) = ${email}`),
    );
    return a;
  }

  private async createSession(
    tx: Tx,
    accountId: string,
    meta: RequestMeta,
  ): Promise<IssuedCitizenSession> {
    const token = newSessionToken();
    const expiresAt = new Date(Date.now() + CITIZEN_SESSION_DAYS * 86_400_000);
    await tx.insert(citizenSessions).values({
      institutionId: P,
      tokenHash: hashToken(token),
      accountId,
      ipAddress: meta.ip ?? null,
      userAgent: meta.userAgent?.slice(0, 300) ?? null,
      expiresAt,
    });
    await tx
      .update(citizenAccounts)
      .set({
        failedLoginCount: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
        lastActiveAt: new Date(),
        deletionWarnedAt: null,
      })
      .where(eq(citizenAccounts.id, accountId));
    return { token, expiresAt };
  }

  private async revokeSessions(tx: Tx, accountId: string) {
    await tx
      .update(citizenSessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(citizenSessions.accountId, accountId), isNull(citizenSessions.revokedAt)));
  }

  private async registerFailure(accountId: string) {
    await this.tx(async (tx) => {
      const [row] = await tx
        .update(citizenAccounts)
        .set({ failedLoginCount: sql`${citizenAccounts.failedLoginCount} + 1` })
        .where(eq(citizenAccounts.id, accountId))
        .returning({ n: citizenAccounts.failedLoginCount });
      if (row && row.n >= MAX_FAILED_LOGINS) {
        await tx
          .update(citizenAccounts)
          .set({
            failedLoginCount: 0,
            lockedUntil: new Date(Date.now() + this.config.lockoutMinutes * 60_000),
          })
          .where(eq(citizenAccounts.id, accountId));
      }
    });
  }

  /** Folosește linkul o singură dată (atomic); aruncă eroare dacă e expirat sau folosit. */
  private async consume(tx: Tx, token: string, purpose: CitizenTokenPurpose): Promise<string> {
    const [row] = await tx
      .update(citizenTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(citizenTokens.tokenHash, hashToken(token)),
          eq(citizenTokens.purpose, purpose),
          isNull(citizenTokens.usedAt),
          gt(citizenTokens.expiresAt, new Date()),
        ),
      )
      .returning({ accountId: citizenTokens.accountId });
    if (!row) throw new BadRequestException(LINK_EXPIRED);
    return row.accountId;
  }

  /** Linkul din email (confirmare, parolă nouă sau intrare), cel mult 3 de același fel pe oră. */
  private async sendLink(
    account: { id: string; email: string; name: string },
    purpose: CitizenTokenPurpose,
  ): Promise<void> {
    const token = newSessionToken();
    const created = await this.tx(async (tx) => {
      const [recent] = await tx
        .select({ n: count() })
        .from(citizenTokens)
        .where(
          and(
            eq(citizenTokens.accountId, account.id),
            eq(citizenTokens.purpose, purpose),
            gt(citizenTokens.createdAt, new Date(Date.now() - 3_600_000)),
          ),
        );
      if (recent!.n >= CITIZEN_LINKS_PER_HOUR) return false;
      await tx.insert(citizenTokens).values({
        institutionId: P,
        accountId: account.id,
        purpose,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + CITIZEN_LINK_MINUTES[purpose] * 60_000),
      });
      return true;
    });
    if (!created) return;
    const url = `${this.config.publicBaseUrl}/cont/${LINK_PATH[purpose]}/${token}`;
    const base = { to: account.email, name: account.name, url, product: this.config.productName };
    const message =
      purpose === 'verify'
        ? citizenVerifyMessage(base)
        : purpose === 'reset'
          ? citizenResetMessage(base)
          : citizenLoginLinkMessage({ ...base, minutes: CITIZEN_LINK_MINUTES.login });
    await this.mail(`citizen_${purpose}`, message);
  }

  private async sentRecently(email: string, kind: string): Promise<boolean> {
    const [row] = await this.tx((tx) =>
      tx
        .select({ n: count() })
        .from(notifications)
        .where(
          and(
            eq(notifications.institutionId, P),
            eq(notifications.kind, kind),
            sql`lower(${notifications.recipient}) = ${email.toLowerCase()}`,
            gt(notifications.createdAt, new Date(Date.now() - 3_600_000)),
          ),
        ),
    );
    return row!.n > 0;
  }

  private async mail(kind: string, message: MailMessage) {
    await this.notifier.send({ institutionId: P, reportId: null, kind }, message);
  }

  private background(fn: () => Promise<void>) {
    void fn().catch((e: Error) => this.logger.error(`Contul de cetățean: ${e.message}`));
  }
}
