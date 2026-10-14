import {
  CappedMap,
  createChallenge,
  randomInt,
  verifySolution,
  type Challenge,
  type Solution,
} from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';
import type { AppConfig } from '../config.js';

const ALGORITHM = 'PBKDF2/SHA-256';
const VALID_MINUTES = 20;

/**
 * Verificare anti-spam invizibilă (ALTCHA, „proof-of-work”), găzduită de noi:
 * browserul cetățeanului face un mic calcul (~1 s) în fundal, cât completează formularul.
 * Fără servicii externe, fără cookie-uri, fără date personale.
 */
export class AltchaGuard {
  // Provocările deja folosite (nu pot fi refolosite). În memorie: suficient pentru un singur server.
  private readonly used = new CappedMap<string, number>({ maxSize: 50_000 });

  constructor(private readonly config: AppConfig) {}

  async challenge(): Promise<Challenge> {
    const { cost, maxCounter, signatureSecret, keySecret } = this.config.altcha;
    return createChallenge({
      algorithm: ALGORITHM,
      cost,
      counter: randomInt(Math.floor(maxCounter / 2), maxCounter),
      deriveKey,
      hmacSignatureSecret: signatureSecret,
      hmacKeySignatureSecret: keySecret,
      expiresAt: new Date(Date.now() + VALID_MINUTES * 60_000),
    });
  }

  /** `payload` = JSON codat base64: { challenge, solution }. */
  async verify(payload: string | undefined): Promise<boolean> {
    if (!payload || payload.length > 10_000) return false;
    let parsed: { challenge?: Challenge; solution?: Solution };
    try {
      parsed = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'));
    } catch {
      return false;
    }
    if (!parsed.challenge?.parameters || !parsed.solution) return false;
    if (parsed.challenge.parameters.algorithm !== ALGORITHM) return false;

    const nonce = parsed.challenge.parameters.nonce;
    if (this.used.has(nonce)) return false;

    const result = await verifySolution({
      challenge: parsed.challenge,
      solution: parsed.solution,
      deriveKey,
      hmacSignatureSecret: this.config.altcha.signatureSecret,
      hmacKeySignatureSecret: this.config.altcha.keySecret,
    }).catch(() => null);
    if (!result?.verified) return false;

    this.used.set(nonce, Date.now());
    return true;
  }
}
