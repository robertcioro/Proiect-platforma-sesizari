import { createHmac, timingSafeEqual } from 'node:crypto';

/*
 * Linkul de urmărire al cetățeanului: ID-ul sesizării + o semnătură (HMAC), în base64url.
 * Nu poate fi ghicit sau fabricat fără cheia serverului; nu se salvează nicăieri, deci poate fi
 * retrimis oricând pe email. (Schimbarea cheii invalidează toate linkurile vechi.)
 */

const SIG_BYTES = 16;

function uuidToBytes(uuid: string): Buffer {
  return Buffer.from(uuid.replace(/-/g, ''), 'hex');
}

function bytesToUuid(b: Buffer): string {
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Două feluri de linkuri, cu semnături diferite (unul nu poate fi transformat în celălalt):
 * - „tracking”: autorul sesizării (vede tot ce a trimis, poate da părerea după rezolvare);
 * - „support”: susținătorii (doar citire, fără poza, adresa și textul autorului).
 */
export type TrackingViewer = 'reporter' | 'supporter';
const PURPOSE: Record<TrackingViewer, string> = { reporter: 'tracking:', supporter: 'support:' };

function sign(id: Buffer, key: Buffer, viewer: TrackingViewer): Buffer {
  return createHmac('sha256', key)
    .update(PURPOSE[viewer])
    .update(id)
    .digest()
    .subarray(0, SIG_BYTES);
}

export function makeTrackingToken(
  reportId: string,
  key: Buffer,
  viewer: TrackingViewer = 'reporter',
): string {
  const id = uuidToBytes(reportId);
  return Buffer.concat([id, sign(id, key, viewer)]).toString('base64url');
}

/** ID-ul sesizării și cine o vede, sau null dacă linkul e invalid ori falsificat. */
export function parseTrackingToken(
  token: string,
  key: Buffer,
): { reportId: string; viewer: TrackingViewer } | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const raw = Buffer.from(token, 'base64url');
  if (raw.length !== 16 + SIG_BYTES) return null;
  const id = raw.subarray(0, 16);
  const sig = raw.subarray(16);
  for (const viewer of ['reporter', 'supporter'] as const) {
    if (timingSafeEqual(sig, sign(id, key, viewer))) return { reportId: bytesToUuid(id), viewer };
  }
  return null;
}

export function trackingUrl(baseUrl: string, slug: string, token: string): string {
  return `${baseUrl}/${slug}/urmarire/${token}`;
}

/** Termenul legal de răspuns (OG 27/2002): 30 de zile de la primire. */
export function legalDeadline(createdAt: Date): Date {
  return new Date(createdAt.getTime() + 30 * 86_400_000);
}
