'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { prepareAntispam } from '../../../../lib/antispam';
import { SupportEmailStep, SupportSent } from '../../sesizare-noua/NearbyReports';
import { requestSupport, supportErrorKey } from '../../sesizare-noua/support-request';

/**
 * „Mă afectează și pe mine” (de pe harta publică): emailul → linkul „Confirmă” pe email.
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
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  // Verificarea anti-spam se calculează în fundal cât timp cetățeanul scrie emailul.
  useEffect(() => {
    prepareAntispam();
  }, []);

  async function send(email: string) {
    setBusy(true);
    setError(null);
    const result = await requestSupport(slug, code, email);
    setBusy(false);
    if (result === 'sent') setSentTo(email);
    else setError(t(supportErrorKey(result)));
  }

  if (sentTo) {
    return (
      <SupportSent email={sentTo} onBack={() => router.push(backHref)} backLabel="backToMap" />
    );
  }
  return (
    <SupportEmailStep
      item={{ title }}
      busy={busy}
      error={error}
      defaultEmail=""
      onSubmit={(email) => void send(email)}
      onBack={() => router.push(backHref)}
      backLabel="backToMap"
    />
  );
}
