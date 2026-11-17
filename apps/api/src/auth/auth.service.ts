import { BadRequestException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import {
  schema,
  verifyAgainstDummy,
  verifyPassword,
  withTenant,
  type Db,
  type Tx,
} from '@sesizo/db';
import { resolveFeatures, type StaffRole } from '@sesizo/shared';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { writeAudit } from '../audit.js';
import type { AppConfig } from '../config.js';
import { CONFIG, DB } from '../tokens.js';
import { readFeatures, roleAllowed } from '../features/features.service.js';
import { validMap, type MapCenter } from '../public/public.service.js';
import type { AuthContext, SessionState } from './auth.types.js';
import { decryptSecret, encryptSecret, hashToken, newSessionToken } from './crypto.js';
import { INVALID_PASSKEY, PasskeysService } from './passkeys.service.js';
import { SecurityAlerts } from './security-alerts.service.js';
import {
  consumeRecoveryCode,
  issueRecoveryCodes,
  remainingRecoveryCodes,
  RECOVERY_CODE_COUNT,
} from './recovery-codes.js';
import { newTotpSecret, totpUri, verifyTotp } from './totp.js';
import type { AuthenticationResponseJSON } from '@simplewebauthn/server';

const { users, sessions, institutions, emailChanges } = schema;

export interface RequestMeta {
  ip?: string | undefined;
  userAgent?: string | undefined;
}

export interface IssuedSession {
  token: string;
  state: SessionState;
  expiresAt: Date;
}

// Același mesaj pentru email inexistent, parolă greșită, cont dezactivat sau blocat:
// nu dezvăluim dacă un email are cont.
const INVALID_CREDENTIALS = {
  code: 'invalid_credentials',
  message: 'Email sau parolă incorecte, sau contul este blocat temporar după prea multe încercări.',
};
export { INVALID_PASSKEY };

const INVALID_CODE = {
  code: 'invalid_code',
  message: 'Cod incorect sau expirat.',
};

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly passkeys: PasskeysService,
    private readonly alerts: SecurityAlerts,
  ) {}

  // ---------- Pasul 1: email + parolă ----------

  async login(email: string, password: string, meta: RequestMeta): Promise<IssuedSession> {
    const [candidate] = await this.db.execute<{
      user_id: string;
      institution_id: string;
      password_hash: string | null;
    }>(sql`select * from auth_find_login_candidate(${email})`);

    if (!candidate) {
      await verifyAgainstDummy(password);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    const institutionId = candidate.institution_id;
    const user = await withTenant(this.db, institutionId, async (tx) => {
      const [u] = await tx
        .select({
          id: users.id,
          isActive: users.isActive,
          role: users.role,
          lockedUntil: users.lockedUntil,
          totpEnabledAt: users.totpEnabledAt,
        })
        .from(users)
        .where(and(eq(users.id, candidate.user_id), eq(users.institutionId, institutionId)));
      // Un rol oprit de proprietarul platformei: contul e tratat ca inactiv (același mesaj).
      return u
        ? {
            ...u,
            isActive: u.isActive && roleAllowed(u.role, await readFeatures(tx, institutionId)),
          }
        : u;
    });
    if (!user) {
      await verifyAgainstDummy(password);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    // Verificarea parolei se face întotdeauna (și pentru conturi blocate), ca timpul de răspuns
    // să nu dezvăluie starea contului.
    const passwordOk = candidate.password_hash
      ? await verifyPassword(candidate.password_hash, password)
      : await verifyAgainstDummy(password);
    const locked = isLocked(user.lockedUntil);

    if (!passwordOk || !user.isActive || locked) {
      await withTenant(this.db, institutionId, async (tx) => {
        // Cât timp contul e blocat, nu prelungim blocarea.
        if (!locked) await this.registerFailure(tx, user.id, institutionId);
        await writeAudit(tx, {
          institutionId,
          actorUserId: user.id,
          action: locked ? 'auth.login.blocked' : 'auth.login.failed',
          entityType: 'user',
          entityId: user.id,
          ipAddress: meta.ip ?? null,
        });
      });
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    // Parola e corectă, dar sesiunea NU e încă activă: urmează 2FA (sau activarea lui).
    // Contorul de încercări greșite NU se resetează aici, ci abia după 2FA reușit;
    // altfel cineva care știe parola ar putea ghici coduri la nesfârșit.
    const state: SessionState = user.totpEnabledAt ? 'mfa_required' : 'mfa_setup_required';
    return withTenant(this.db, institutionId, async (tx) => {
      const issued = await this.createSession(tx, {
        userId: user.id,
        institutionId,
        state,
        ttlMs: this.config.pendingSessionMinutes * 60_000,
        meta,
      });
      await writeAudit(tx, {
        institutionId,
        actorUserId: user.id,
        action: 'auth.login.password_ok',
        entityType: 'user',
        entityId: user.id,
        ipAddress: meta.ip ?? null,
      });
      return issued;
    });
  }

  // ---------- Pasul 2a: prima activare a 2FA ----------

  async startTotpSetup(auth: AuthContext): Promise<{ otpauthUri: string; secret: string }> {
    this.requireState(auth, 'mfa_setup_required');
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const [u] = await tx.select({ email: users.email }).from(users).where(this.ownUser(auth));
      if (!u) throw new UnauthorizedException(INVALID_CREDENTIALS);
      const secret = newTotpSecret();
      await tx
        .update(users)
        .set({ totpPendingSecretEnc: encryptSecret(secret, this.config.totpEncryptionKey) })
        .where(this.ownUser(auth));
      return { otpauthUri: totpUri(secret, this.config.productName, u.email), secret };
    });
  }

  async confirmTotpSetup(
    auth: AuthContext,
    code: string,
    meta: RequestMeta,
  ): Promise<IssuedSession & { recoveryCodes: string[] }> {
    this.requireState(auth, 'mfa_setup_required');
    const outcome = await withTenant(this.db, auth.institutionId, async (tx) => {
      const [u] = await tx
        .select({ pending: users.totpPendingSecretEnc, lockedUntil: users.lockedUntil })
        .from(users)
        .where(this.ownUser(auth));
      if (!u?.pending) return { kind: 'no_pending' as const };

      const step = isLocked(u.lockedUntil)
        ? null
        : verifyTotp(decryptSecret(u.pending, this.config.totpEncryptionKey), code);
      if (step === null) {
        await this.registerMfaFailure(tx, auth, meta);
        return { kind: 'failed' as const };
      }

      await tx
        .update(users)
        .set({
          totpSecretEnc: u.pending,
          totpPendingSecretEnc: null,
          totpEnabledAt: new Date(),
          totpLastUsedStep: step,
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: new Date(),
        })
        .where(this.ownUser(auth));
      await writeAudit(tx, this.auditFor(auth, 'auth.2fa.enabled', meta));
      await writeAudit(tx, this.auditFor(auth, 'auth.login.success', meta));
      // Codurile de recuperare: pentru zilele fără telefon (se arată o singură dată, acum).
      const recoveryCodes = await issueRecoveryCodes(
        tx,
        auth.institutionId,
        auth.userId,
        this.config.recoveryCodeKey,
      );
      return {
        kind: 'ok' as const,
        session: { ...(await this.activate(tx, auth, meta)), recoveryCodes },
      };
    });

    if (outcome.kind === 'no_pending') {
      throw new BadRequestException({
        code: 'totp_setup_not_started',
        message: 'Mai întâi pornește activarea autentificării în doi pași.',
      });
    }
    if (outcome.kind === 'failed') throw new UnauthorizedException(INVALID_CODE);
    return outcome.session;
  }

  // ---------- Pasul 2b: cod 2FA la fiecare login ----------

  async verifyTotpLogin(
    auth: AuthContext,
    code: string,
    meta: RequestMeta,
  ): Promise<IssuedSession> {
    this.requireState(auth, 'mfa_required');
    const outcome = await withTenant(this.db, auth.institutionId, async (tx) => {
      await this.refuseTotpIfPasskeyRequired(tx, auth);
      if (!(await this.checkTotp(tx, auth, code, meta))) return { kind: 'failed' as const };
      return { kind: 'ok' as const, session: await this.loginSucceeded(tx, auth, meta, 'totp') };
    });
    if (outcome.kind === 'failed') throw new UnauthorizedException(INVALID_CODE);
    return outcome.session;
  }

  /** Pasul 2 cu o cheie de securitate (în locul codului de 6 cifre). */
  async verifyPasskeyLogin(
    auth: AuthContext,
    response: AuthenticationResponseJSON,
    meta: RequestMeta,
  ): Promise<IssuedSession> {
    this.requireState(auth, 'mfa_required');
    const outcome = await withTenant(this.db, auth.institutionId, async (tx) => {
      const [u] = await tx
        .select({ lockedUntil: users.lockedUntil })
        .from(users)
        .where(this.ownUser(auth));
      if (isLocked(u?.lockedUntil ?? null) || !(await this.passkeys.verify(tx, auth, response))) {
        await this.registerMfaFailure(tx, auth, meta);
        return { kind: 'failed' as const };
      }
      return { kind: 'ok' as const, session: await this.loginSucceeded(tx, auth, meta, 'passkey') };
    });
    if (outcome.kind === 'failed') throw new UnauthorizedException(INVALID_PASSKEY);
    return outcome.session;
  }

  /**
   * Pasul 2 cu un cod de recuperare (persoana nu are telefonul la ea). Codul nu mai merge a doua
   * oară; greșelile contează la blocare, ca la codul din aplicație. Persoana află pe email.
   */
  async verifyRecoveryLogin(
    auth: AuthContext,
    code: string,
    meta: RequestMeta,
  ): Promise<IssuedSession & { remaining: number }> {
    this.requireState(auth, 'mfa_required');
    const outcome = await withTenant(this.db, auth.institutionId, async (tx) => {
      // Proprietarul platformei cu cheie de securitate: doar cheia (codurile nu o înlocuiesc).
      await this.refuseTotpIfPasskeyRequired(tx, auth);
      const [u] = await tx
        .select({ lockedUntil: users.lockedUntil })
        .from(users)
        .where(this.ownUser(auth));
      const remaining = isLocked(u?.lockedUntil ?? null)
        ? null
        : await consumeRecoveryCode(
            tx,
            auth.institutionId,
            auth.userId,
            code,
            this.config.recoveryCodeKey,
          );
      if (remaining === null) {
        await this.registerMfaFailure(tx, auth, meta);
        return { kind: 'failed' as const };
      }
      await writeAudit(tx, {
        ...this.auditFor(auth, 'auth.2fa.recovery_used', meta),
        metadata: { remaining },
      });
      const session = await this.loginSucceeded(tx, auth, meta, 'recovery_code');
      return { kind: 'ok' as const, session: { ...session, remaining } };
    });
    if (outcome.kind === 'failed') throw new UnauthorizedException(INVALID_CODE);
    const who = { userId: auth.userId, institutionId: auth.institutionId };
    setImmediate(() => void this.alerts.recoveryCodeUsed(who, outcome.session.remaining));
    return outcome.session;
  }

  /** Câte coduri de recuperare mai are persoana (din câte). */
  async recoveryStatus(auth: AuthContext) {
    this.requireState(auth, 'active');
    const remaining = await withTenant(this.db, auth.institutionId, (tx) =>
      remainingRecoveryCodes(tx, auth.institutionId, auth.userId),
    );
    return { remaining, total: RECOVERY_CODE_COUNT };
  }

  /** Coduri noi (cele vechi nu mai merg). Cere confirmarea recentă a identității (în controller). */
  async regenerateRecoveryCodes(auth: AuthContext, meta: RequestMeta) {
    this.requireState(auth, 'active');
    const codes = await withTenant(this.db, auth.institutionId, async (tx) => {
      const [u] = await tx
        .select({ totp: users.totpSecretEnc })
        .from(users)
        .where(this.ownUser(auth));
      const passkeys = await this.passkeys.count(tx, auth);
      if (!u?.totp && passkeys === 0) {
        throw new BadRequestException({
          code: 'mfa_not_enabled',
          message: 'Mai întâi activează autentificarea în doi pași.',
        });
      }
      await writeAudit(tx, this.auditFor(auth, 'auth.2fa.recovery_regenerated', meta));
      return issueRecoveryCodes(tx, auth.institutionId, auth.userId, this.config.recoveryCodeKey);
    });
    const who = { userId: auth.userId, institutionId: auth.institutionId };
    setImmediate(() => void this.alerts.recoveryCodesRegenerated(who));
    return { codes };
  }

  // ---------- Reconfirmarea identității (acțiuni periculoase) ----------

  /** Codul de 6 cifre, din nou: acțiunile periculoase merg următoarele 5 minute. */
  async reauthTotp(auth: AuthContext, code: string, meta: RequestMeta): Promise<void> {
    this.requireState(auth, 'active');
    const ok = await withTenant(this.db, auth.institutionId, async (tx) => {
      await this.refuseTotpIfPasskeyRequired(tx, auth);
      if (!(await this.checkTotp(tx, auth, code, meta))) return false;
      await this.markReauth(tx, auth, meta, 'totp');
      return true;
    });
    if (!ok) throw new UnauthorizedException(INVALID_CODE);
  }

  /** Cheia de securitate, din nou: acțiunile periculoase merg următoarele 5 minute. */
  async reauthPasskey(
    auth: AuthContext,
    response: AuthenticationResponseJSON,
    meta: RequestMeta,
  ): Promise<void> {
    this.requireState(auth, 'active');
    const ok = await withTenant(this.db, auth.institutionId, async (tx) => {
      if (!(await this.passkeys.verify(tx, auth, response))) {
        await this.registerMfaFailure(tx, auth, meta);
        return false;
      }
      await this.markReauth(tx, auth, meta, 'passkey');
      return true;
    });
    if (!ok) throw new UnauthorizedException(INVALID_PASSKEY);
  }

  private async markReauth(tx: Tx, auth: AuthContext, meta: RequestMeta, method: string) {
    await tx.update(sessions).set({ reauthAt: new Date() }).where(eq(sessions.id, auth.sessionId));
    await writeAudit(tx, { ...this.auditFor(auth, 'auth.reauth', meta), metadata: { method } });
  }

  /** Proprietarul platformei cu cheie de securitate nu mai poate folosi codul de 6 cifre. */
  private async refuseTotpIfPasskeyRequired(tx: Tx, auth: AuthContext) {
    if (auth.role === 'super_admin' && (await this.passkeys.count(tx, auth)) > 0) {
      throw new UnauthorizedException({
        code: 'passkey_required',
        message: 'Pentru acest cont, folosește cheia de securitate.',
      });
    }
  }

  /** Verifică codul de 6 cifre (fără reutilizare); o greșeală contează la blocarea contului. */
  private async checkTotp(tx: Tx, auth: AuthContext, code: string, meta: RequestMeta) {
    const [u] = await tx
      .select({
        secret: users.totpSecretEnc,
        lastStep: users.totpLastUsedStep,
        lockedUntil: users.lockedUntil,
      })
      .from(users)
      .where(this.ownUser(auth));
    if (!u?.secret) throw new UnauthorizedException(INVALID_CODE);
    const step = isLocked(u.lockedUntil)
      ? null
      : verifyTotp(decryptSecret(u.secret, this.config.totpEncryptionKey), code);
    // Un cod deja folosit (același interval sau unul mai vechi) este refuzat.
    if (step === null || (u.lastStep !== null && step <= u.lastStep)) {
      await this.registerMfaFailure(tx, auth, meta);
      return false;
    }
    await tx.update(users).set({ totpLastUsedStep: step }).where(this.ownUser(auth));
    return true;
  }

  /** 2FA reușit: contorul de greșeli la zero, ultima autentificare, sesiune nouă. */
  private async loginSucceeded(tx: Tx, auth: AuthContext, meta: RequestMeta, method: string) {
    await tx
      .update(users)
      .set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() })
      .where(this.ownUser(auth));
    await writeAudit(tx, {
      ...this.auditFor(auth, 'auth.login.success', meta),
      metadata: { method },
    });
    return this.activate(tx, auth, meta);
  }

  // ---------- Sesiune: logout, profil, citire din cookie ----------

  async logout(auth: AuthContext, meta: RequestMeta): Promise<void> {
    await withTenant(this.db, auth.institutionId, async (tx) => {
      await tx
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.id, auth.sessionId), isNull(sessions.revokedAt)));
      await writeAudit(tx, this.auditFor(auth, 'auth.logout', meta));
    });
  }

  async me(auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const [row] = await tx
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          phone: users.phone,
          role: users.role,
          institution: {
            id: institutions.id,
            name: institutions.name,
            slug: institutions.slug,
            branding: institutions.branding,
            features: institutions.features,
            settings: institutions.settings,
          },
        })
        .from(users)
        .innerJoin(institutions, eq(institutions.id, users.institutionId))
        .where(this.ownUser(auth));
      if (!row) throw new UnauthorizedException();
      // Modul suport: sesiunea a fost deschisă de proprietarul platformei (motiv, până când).
      const [session] = await tx
        .select({
          supportBy: sessions.supportBy,
          supportReason: sessions.supportReason,
          expiresAt: sessions.expiresAt,
        })
        .from(sessions)
        .where(
          and(eq(sessions.id, auth.sessionId), eq(sessions.institutionId, auth.institutionId)),
        );
      const support = session?.supportBy
        ? { reason: session.supportReason, until: session.expiresAt }
        : null;
      // Doar culorile (aspectul panoului), plus versiunea stemei pentru adresa ei.
      const b = (row.institution.branding ?? {}) as {
        actionColor?: string;
        actionHoverColor?: string;
        logo?: { version: number };
      };
      // Cheile de securitate: proprietarul platformei trebuie să aibă cel puțin una.
      const passkeys = await this.passkeys.count(tx, auth);
      // Adresa nouă care așteaptă confirmarea (din „Contul meu”), dacă există.
      const [pending] = await tx
        .select({ newEmail: emailChanges.newEmail })
        .from(emailChanges)
        .where(
          and(
            eq(emailChanges.userId, auth.userId),
            eq(emailChanges.institutionId, auth.institutionId),
            isNull(emailChanges.usedAt),
            isNull(emailChanges.revokedAt),
            gt(emailChanges.expiresAt, sql`now()`),
          ),
        )
        .orderBy(desc(emailChanges.createdAt))
        .limit(1);
      return {
        ...row,
        pendingEmail: pending?.newEmail ?? null,
        support,
        security: { passkeys, passkeyRequired: row.role === 'super_admin' && passkeys === 0 },
        institution: {
          id: row.institution.id,
          name: row.institution.name,
          slug: row.institution.slug,
          // Centrul hărții primăriei (din setări), pentru hărțile din panou fără puncte.
          map: validMap(
            ((row.institution.settings ?? {}) as { map?: Partial<MapCenter> }).map ?? null,
          ),
          // Funcțiile pornite (panoul ascunde ce e oprit; serverul refuză oricum).
          features: resolveFeatures(row.institution.features),
          branding: {
            actionColor: b.actionColor,
            actionHoverColor: b.actionHoverColor,
            logoVersion: b.logo?.version ?? null,
          },
        },
      };
    });
  }

  /** Din token-ul din cookie află cine face cererea. null = sesiune inexistentă/expirată. */
  async resolveSession(token: string): Promise<AuthContext | null> {
    const [row] = await this.db.execute<{
      session_id: string;
      user_id: string;
      institution_id: string;
      role: StaffRole;
      state: SessionState;
      last_seen_at: Date | string;
    }>(sql`select * from auth_resolve_session(${hashToken(token)})`);
    if (!row) return null;

    const auth: AuthContext = {
      sessionId: row.session_id,
      userId: row.user_id,
      institutionId: row.institution_id,
      role: row.role,
      state: row.state,
    };

    const idleMs = Date.now() - new Date(row.last_seen_at).getTime();
    const idleLimit =
      row.role === 'super_admin' ? this.config.platformIdleMinutes : this.config.idleMinutes;
    if (row.state === 'active' && idleMs > idleLimit * 60_000) {
      await withTenant(this.db, auth.institutionId, (tx) =>
        tx.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, auth.sessionId)),
      );
      return null;
    }
    // Actualizăm „ultima activitate” cel mult o dată pe minut, ca să nu scriem la fiecare cerere.
    if (idleMs > 60_000) {
      await withTenant(this.db, auth.institutionId, (tx) =>
        tx.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, auth.sessionId)),
      );
    }
    return auth;
  }

  // ---------- Detalii interne ----------

  private async createSession(
    tx: Tx,
    p: {
      userId: string;
      institutionId: string;
      state: SessionState;
      ttlMs: number;
      meta: RequestMeta;
      reauthAt?: Date;
    },
  ): Promise<IssuedSession> {
    const token = newSessionToken();
    const expiresAt = new Date(Date.now() + p.ttlMs);
    await tx.insert(sessions).values({
      tokenHash: hashToken(token),
      userId: p.userId,
      institutionId: p.institutionId,
      state: p.state,
      expiresAt,
      ipAddress: p.meta.ip ?? null,
      userAgent: p.meta.userAgent?.slice(0, 500) ?? null,
      reauthAt: p.reauthAt ?? null,
    });
    return { token, state: p.state, expiresAt };
  }

  /** După 2FA reușit: sesiunea provizorie se închide și se emite un token NOU (anti „session fixation”). */
  private async activate(tx: Tx, auth: AuthContext, meta: RequestMeta): Promise<IssuedSession> {
    await tx.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, auth.sessionId));
    return this.createSession(tx, {
      userId: auth.userId,
      institutionId: auth.institutionId,
      state: 'active',
      ttlMs:
        (auth.role === 'super_admin'
          ? this.config.platformSessionHours
          : this.config.sessionHours) * 3_600_000,
      meta,
      // Tocmai a trecut de 2FA: acțiunile periculoase merg fără o nouă confirmare câteva minute.
      reauthAt: new Date(),
    });
  }

  /** Crește contorul de încercări greșite; la limită, blochează contul temporar. */
  private async registerFailure(tx: Tx, userId: string, institutionId: string): Promise<boolean> {
    const [row] = await tx
      .update(users)
      .set({ failedLoginCount: sql`${users.failedLoginCount} + 1` })
      .where(eq(users.id, userId))
      .returning({ count: users.failedLoginCount, email: users.email, name: users.name });
    if (row && row.count >= this.config.maxFailedLogins) {
      await tx
        .update(users)
        .set({
          failedLoginCount: 0,
          lockedUntil: new Date(Date.now() + this.config.lockoutMinutes * 60_000),
        })
        .where(eq(users.id, userId));
      // Persoana află pe email (dacă nu a încercat ea, cineva îi poate cunoaște parola).
      // Emailul pleacă după ce operația curentă din bază se încheie: nu o ține deschisă cât
      // durează trimiterea și nu cere o a doua conexiune în timpul ei.
      const person = { email: row.email, name: row.name };
      setImmediate(() => void this.alerts.accountLocked(institutionId, person));
      return true;
    }
    return false;
  }

  /** Cod 2FA greșit: contează la blocarea contului; după prea multe, sesiunea provizorie se închide. */
  private async registerMfaFailure(tx: Tx, auth: AuthContext, meta: RequestMeta): Promise<void> {
    const lockedNow = await this.registerFailure(tx, auth.userId, auth.institutionId);
    const [s] = await tx
      .update(sessions)
      .set({ mfaFailedAttempts: sql`${sessions.mfaFailedAttempts} + 1` })
      .where(eq(sessions.id, auth.sessionId))
      .returning({ attempts: sessions.mfaFailedAttempts });
    if (lockedNow || (s && s.attempts >= this.config.maxFailedLogins)) {
      await tx
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(eq(sessions.id, auth.sessionId));
    }
    await writeAudit(tx, this.auditFor(auth, 'auth.2fa.failed', meta));
  }

  private requireState(auth: AuthContext, state: SessionState) {
    if (auth.state !== state) {
      throw new UnauthorizedException({
        code: 'wrong_session_state',
        message: 'Pas de autentificare invalid.',
      });
    }
  }

  // Filtru explicit pe instituție, pe lângă RLS (apărare dublă).
  private ownUser(auth: AuthContext) {
    return and(eq(users.id, auth.userId), eq(users.institutionId, auth.institutionId));
  }

  private auditFor(auth: AuthContext, action: string, meta: RequestMeta) {
    return {
      institutionId: auth.institutionId,
      actorUserId: auth.userId,
      action,
      entityType: 'user',
      entityId: auth.userId,
      ipAddress: meta.ip ?? null,
    };
  }
}

function isLocked(lockedUntil: Date | null): boolean {
  return lockedUntil !== null && lockedUntil.getTime() > Date.now();
}
