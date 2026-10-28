import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { and, asc, count, eq } from 'drizzle-orm';
import { writeAudit } from '../audit.js';
import type { AppConfig } from '../config.js';
import { CONFIG, DB } from '../tokens.js';
import { SecurityAlerts } from './security-alerts.service.js';
import type { AuthContext } from './auth.types.js';
import type { RequestMeta } from './auth.service.js';

const { userPasskeys, sessions, users } = schema;
const CHALLENGE_MINUTES = 5;

export const INVALID_PASSKEY = {
  code: 'invalid_passkey',
  message: 'Cheia de securitate nu a putut fi verificată.',
};

/**
 * Cheile de securitate (passkeys, WebAuthn): amprentă, Face ID, Windows Hello sau o cheie fizică.
 * Spre deosebire de codul de 6 cifre, nu pot fi folosite pe un site fals (nu se pot „pescui”).
 * Provocarea (challenge) se păstrează în sesiune, 5 minute, și se folosește o singură dată.
 */
@Injectable()
export class PasskeysService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly alerts: SecurityAlerts,
  ) {}

  list(auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, (tx) =>
      tx
        .select({
          id: userPasskeys.id,
          name: userPasskeys.name,
          createdAt: userPasskeys.createdAt,
          lastUsedAt: userPasskeys.lastUsedAt,
        })
        .from(userPasskeys)
        .where(this.mine(auth))
        .orderBy(asc(userPasskeys.createdAt)),
    );
  }

  async count(tx: Tx, auth: Pick<AuthContext, 'userId' | 'institutionId'>): Promise<number> {
    const [row] = await tx.select({ n: count() }).from(userPasskeys).where(this.mine(auth));
    return row?.n ?? 0;
  }

  /** Pasul 1 al adăugării: opțiunile pentru browser (fără cheile deja adăugate). */
  registrationOptions(auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const [u] = await tx
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(and(eq(users.id, auth.userId), eq(users.institutionId, auth.institutionId)));
      if (!u) throw new UnauthorizedException();
      const existing = await tx
        .select({ id: userPasskeys.credentialId, transports: userPasskeys.transports })
        .from(userPasskeys)
        .where(this.mine(auth));
      const options = await generateRegistrationOptions({
        rpName: this.config.productName,
        rpID: this.config.webauthn.rpId,
        userName: u.email,
        userDisplayName: u.name,
        userID: isoBase64URL.toBuffer(isoBase64URL.fromUTF8String(auth.userId)),
        attestationType: 'none',
        excludeCredentials: existing.map((c) => ({
          id: c.id,
          transports: (c.transports ?? undefined) as AuthenticatorTransport[] | undefined,
        })),
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      });
      await this.saveChallenge(tx, auth, options.challenge);
      return options;
    });
  }

  /** Pasul 2 al adăugării: verifică răspunsul browserului și salvează cheia publică. */
  async register(
    auth: AuthContext,
    response: RegistrationResponseJSON,
    name: string,
    meta: RequestMeta,
  ) {
    // Un răspuns greșit NU anulează tranzacția: provocarea rămâne consumată (o singură încercare).
    const added = await withTenant(this.db, auth.institutionId, async (tx) => {
      const challenge = await this.takeChallenge(tx, auth).catch(() => null);
      if (!challenge) return null;
      let verified;
      try {
        verified = await verifyRegistrationResponse({
          response,
          expectedChallenge: challenge,
          expectedOrigin: this.config.webauthn.origins,
          expectedRPID: this.config.webauthn.rpId,
          requireUserVerification: true,
        });
      } catch {
        return null;
      }
      if (!verified.verified || !verified.registrationInfo) return null;
      const { credential } = verified.registrationInfo;
      const [row] = await tx
        .insert(userPasskeys)
        .values({
          institutionId: auth.institutionId,
          userId: auth.userId,
          credentialId: credential.id,
          publicKey: isoBase64URL.fromBuffer(credential.publicKey),
          counter: credential.counter,
          transports: credential.transports ?? null,
          name,
        })
        .returning({ id: userPasskeys.id });
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'auth.passkey_added',
        entityType: 'user',
        entityId: auth.userId,
        metadata: { name },
        ipAddress: meta.ip ?? null,
      });
      return { id: row!.id };
    });
    if (!added) throw new BadRequestException(INVALID_PASSKEY);
    await this.alerts.passkeyChanged(auth, 'added', name);
    return added;
  }

  /**
   * Ștergerea unei chei. Proprietarul platformei nu-și poate șterge ultima cheie (altfel ar reveni
   * la codul de 6 cifre, mai slab); pentru o cheie pierdută există comanda de recuperare.
   */
  async remove(auth: AuthContext, id: string, meta: RequestMeta) {
    const name = await withTenant(this.db, auth.institutionId, async (tx) => {
      if (auth.role === 'super_admin' && (await this.count(tx, auth)) <= 1) {
        throw new ConflictException({
          code: 'last_passkey',
          message: 'Contul de proprietar trebuie să aibă cel puțin o cheie de securitate.',
        });
      }
      const removed = await tx
        .delete(userPasskeys)
        .where(and(eq(userPasskeys.id, id), this.mine(auth)))
        .returning({ name: userPasskeys.name });
      if (!removed.length)
        throw new NotFoundException({ code: 'not_found', message: 'Nu există.' });
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'auth.passkey_removed',
        entityType: 'user',
        entityId: auth.userId,
        metadata: { name: removed[0]!.name },
        ipAddress: meta.ip ?? null,
      });
      return removed[0]!.name;
    });
    await this.alerts.passkeyChanged(auth, 'removed', name);
  }

  /** Opțiunile pentru folosirea unei chei (la intrare sau la reconfirmare). */
  authenticationOptions(auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const keys = await tx
        .select({ id: userPasskeys.credentialId, transports: userPasskeys.transports })
        .from(userPasskeys)
        .where(this.mine(auth));
      if (!keys.length) {
        throw new NotFoundException({
          code: 'no_passkey',
          message: 'Contul nu are nicio cheie de securitate.',
        });
      }
      const options = await generateAuthenticationOptions({
        rpID: this.config.webauthn.rpId,
        userVerification: 'required',
        allowCredentials: keys.map((k) => ({
          id: k.id,
          transports: (k.transports ?? undefined) as AuthenticatorTransport[] | undefined,
        })),
      });
      await this.saveChallenge(tx, auth, options.challenge);
      return options;
    });
  }

  /**
   * Verifică semnătura cheii (în tranzacția dată). Întoarce false dacă nu e valabilă;
   * contorul de semnături trebuie să crească (o cheie clonată ar repeta valori vechi).
   */
  async verify(tx: Tx, auth: AuthContext, response: AuthenticationResponseJSON): Promise<boolean> {
    const challenge = await this.takeChallenge(tx, auth).catch(() => null);
    if (!challenge) return false;
    const [key] = await tx
      .select()
      .from(userPasskeys)
      .where(and(eq(userPasskeys.credentialId, response.id), this.mine(auth)));
    if (!key) return false;
    try {
      const result = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: this.config.webauthn.origins,
        expectedRPID: this.config.webauthn.rpId,
        requireUserVerification: true,
        credential: {
          id: key.credentialId,
          publicKey: isoBase64URL.toBuffer(key.publicKey),
          counter: key.counter,
          transports: (key.transports ?? undefined) as AuthenticatorTransport[] | undefined,
        },
      });
      if (!result.verified) return false;
      await tx
        .update(userPasskeys)
        .set({ counter: result.authenticationInfo.newCounter, lastUsedAt: new Date() })
        .where(eq(userPasskeys.id, key.id));
      return true;
    } catch {
      return false;
    }
  }

  private mine(auth: Pick<AuthContext, 'userId' | 'institutionId'>) {
    return and(
      eq(userPasskeys.userId, auth.userId),
      eq(userPasskeys.institutionId, auth.institutionId),
    );
  }

  private async saveChallenge(tx: Tx, auth: AuthContext, challenge: string) {
    await tx
      .update(sessions)
      .set({
        webauthnChallenge: challenge,
        webauthnChallengeExpiresAt: new Date(Date.now() + CHALLENGE_MINUTES * 60_000),
      })
      .where(eq(sessions.id, auth.sessionId));
  }

  /** Provocarea în curs (o singură folosire: se șterge imediat). */
  private async takeChallenge(tx: Tx, auth: AuthContext): Promise<string> {
    const [s] = await tx
      .select({
        challenge: sessions.webauthnChallenge,
        expiresAt: sessions.webauthnChallengeExpiresAt,
      })
      .from(sessions)
      .where(eq(sessions.id, auth.sessionId))
      .for('update');
    await tx
      .update(sessions)
      .set({ webauthnChallenge: null, webauthnChallengeExpiresAt: null })
      .where(eq(sessions.id, auth.sessionId));
    if (!s?.challenge || !s.expiresAt || s.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException(INVALID_PASSKEY);
    }
    return s.challenge;
  }
}
