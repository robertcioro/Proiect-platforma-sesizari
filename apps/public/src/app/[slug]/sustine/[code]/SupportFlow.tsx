'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { prepareAntispam, takeAntispam } from '../../../../lib/antispam';
import { CodeStep } from '../../sesizare-noua/CodeStep';
import { SupportEmailStep } from '../../sesizare-noua/NearbyReports';

/**
 * „Mă afectează și pe mine” (de pe harta publică): emailul → codul de 6 cifre → susținere.
 * Aceiași pași ca în formularul de sesizare, fără restul formularului.
 */
export function SupportFlow({
  slug,
  code,
  title,
  backHref,
}: {
  slug: string;
  code: string;
  title: string;
  backHref: string;
}) {
  const t = useTranslations('form');
  const tc = useTranslations('form.code');
  const router = useRouter();
  const [phase, setPhase] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeInfo, setCodeInfo] = useState<string | null>(null);
  const [verification, setVerification] = useState<{ id: string; email: string } | null>(null);

  // Verificarea anti-spam se calculează în fundal cât timp cetățeanul scrie emailul.
  useEffect(() => {
    prepareAntispam();
  }, []);

  async function requestCode(email: string, resend = false) {
    setBusy(true);
    setError(null);
    setCodeError(null);
    try {
      const altcha = await takeAntispam();
      const res = await fetch(`/api/public/institutions/${slug}/email-verifications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, altcha }),
      });
      if (res.status === 201) {
        const { verificationId } = (await res.json()) as { verificationId: string };
        setVerification({ id: verificationId, email });
        setCodeInfo(resend ? tc('resent') : null);
        setPhase('code');
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      const key =
        body.code === 'daily_limit'
          ? 'daily_limit'
          : res.status === 429
            ? 'rate_limited'
            : body.code === 'antispam_failed'
              ? 'antispam_failed'
              : body.code === 'email_failed'
                ? 'email_failed'
                : 'unknown';
      (phase === 'code' ? setCodeError : setError)(t(`errors.${key}`));
    } catch {
      (phase === 'code' ? setCodeError : setError)(t('errors.network'));
    } finally {
      setBusy(false);
    }
  }

  async function confirmCode(value: string) {
    if (!verification) return;
    setBusy(true);
    setCodeError(null);
    setCodeInfo(null);
    try {
      const res = await fetch(
        `/api/public/institutions/${slug}/email-verifications/${verification.id}/confirm`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: value }),
        },
      );
      const body = (await res.json().catch(() => ({}))) as {
        emailToken?: string;
        code?: string;
        attemptsLeft?: number;
      };
      if (!res.ok || !body.emailToken) {
        setCodeError(
          body.code === 'invalid_code'
            ? tc('invalid', { left: body.attemptsLeft ?? 0 })
            : body.code === 'code_expired'
              ? tc('expired')
              : t('errors.unknown'),
        );
        setBusy(false);
        return;
      }
      const sent = await fetch(
        `/api/public/institutions/${slug}/reports/${encodeURIComponent(code)}/support`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ emailToken: body.emailToken }),
        },
      );
      if (sent.ok) {
        const done = (await sent.json()) as { trackingToken: string };
        router.push(`/${slug}/urmarire/${encodeURIComponent(done.trackingToken)}`);
        return;
      }
      setPhase('email');
      setError(
        sent.status === 409
          ? t('nearby.closedMeanwhile')
          : sent.status === 429
            ? t('errors.rate_limited')
            : t('errors.unknown'),
      );
    } catch {
      setCodeError(t('errors.network'));
    }
    setBusy(false);
  }

  if (phase === 'code' && verification) {
    return (
      <CodeStep
        purpose="support"
        email={verification.email}
        busy={busy}
        error={codeError}
        info={codeInfo}
        onConfirm={(value) => void confirmCode(value)}
        onResend={() => void requestCode(verification.email, true)}
        onChangeEmail={() => {
          setCodeError(null);
          setPhase('email');
        }}
      />
    );
  }
  return (
    <SupportEmailStep
      item={{ title }}
      busy={busy}
      error={error}
      defaultEmail={verification?.email ?? ''}
      onSubmit={(email) => void requestCode(email)}
      onBack={() => router.push(backHref)}
      backLabel="backToMap"
    />
  );
}
