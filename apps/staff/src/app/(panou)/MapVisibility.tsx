'use client';

import { Alert, Button } from '@sesizo/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/**
 * Harta publică: sesizarea apare automat după validare; operatorul o poate ascunde
 * (ex. o problemă în curtea unei școli) și o poate arăta din nou.
 */
export function MapVisibility({
  reportId,
  isPublic,
  canBePublic,
}: {
  reportId: string;
  isPublic: boolean;
  canBePublic: boolean;
}) {
  const t = useTranslations('mapVisibility');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function toggle() {
    setBusy(true);
    setError(false);
    try {
      const res = await fetch(`/api/reports/${reportId}/visibility`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ isPublic: !isPublic }),
      });
      if (res.ok) router.refresh();
      else setError(true);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="map-visibility">
      <p className="map-visibility__state">
        {isPublic ? t('shown') : canBePublic ? t('hidden') : t('notYet')}
      </p>
      {error && <Alert tone="error">{t('error')}</Alert>}
      {(isPublic || canBePublic) && (
        <Button variant="secondary" disabled={busy} onClick={() => void toggle()}>
          {isPublic ? t('hide') : t('show')}
        </Button>
      )}
    </div>
  );
}
