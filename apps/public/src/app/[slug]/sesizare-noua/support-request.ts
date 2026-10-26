import { takeAntispam } from '../../../lib/antispam';

export type SupportRequestResult = 'sent' | 'closed' | 'rate_limited' | 'antispam' | 'error';

/**
 * „Mă afectează și pe mine”: trimite emailul cu linkul de confirmare.
 * Susținerea se numără după ce cetățeanul apasă „Confirmă susținerea” în email.
 */
export async function requestSupport(
  slug: string,
  code: string,
  email: string,
): Promise<SupportRequestResult> {
  try {
    const res = await fetch(
      `/api/public/institutions/${slug}/reports/${encodeURIComponent(code)}/support`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, altcha: await takeAntispam() }),
      },
    );
    if (res.ok) return 'sent';
    const body = (await res.json().catch(() => ({}))) as { code?: string };
    if (res.status === 409) return 'closed';
    if (res.status === 429) return 'rate_limited';
    if (body.code === 'antispam_failed') return 'antispam';
    return 'error';
  } catch {
    return 'error';
  }
}

/** Mesajul de eroare (cheie din „form”) pentru un rezultat nereușit. */
export function supportErrorKey(r: Exclude<SupportRequestResult, 'sent'>): string {
  return {
    closed: 'nearby.closedMeanwhile',
    rate_limited: 'errors.rate_limited',
    antispam: 'errors.antispam_failed',
    error: 'errors.unknown',
  }[r];
}
