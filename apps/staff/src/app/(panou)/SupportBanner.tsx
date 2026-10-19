'use client';

import { Button } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/**
 * Banda „Mod suport”: proprietarul platformei lucrează în panoul instituției.
 * Rămâne vizibilă pe toate paginile, cu ieșirea la îndemână.
 */
export function SupportBanner({
  institution,
  reason,
  until,
}: {
  institution: string;
  reason: string;
  until: string;
}) {
  const t = useTranslations('support');
  const [busy, setBusy] = useState(false);
  const time = new Intl.DateTimeFormat('ro-RO', {
    timeZone: 'Europe/Bucharest',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(until));

  async function exit() {
    setBusy(true);
    try {
      await fetch('/api/support/exit', { method: 'POST', credentials: 'same-origin' });
    } finally {
      // Încărcare completă: cookie-ul de sesiune s-a schimbat.
      window.location.assign('/platforma');
    }
  }

  return (
    <div className="support-banner" role="region" aria-label={t('label')}>
      <p>
        <strong>{t('title', { institution, time })}</strong>
        <span className="support-banner__reason">{t('reason', { reason })}</span>
        <span className="support-banner__reason">{t('visible')}</span>
      </p>
      <Button variant="secondary" disabled={busy} onClick={() => void exit()}>
        {t('exit')}
      </Button>
    </div>
  );
}
