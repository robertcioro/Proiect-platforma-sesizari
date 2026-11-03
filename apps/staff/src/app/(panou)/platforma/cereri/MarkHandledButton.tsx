'use client';

import { Alert, Button } from '@sesizo/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/** „Am contactat-o”: cererea trece la cele rezolvate (rămâne în jurnal cine și când). */
export function MarkHandledButton({ id }: { id: string }) {
  const t = useTranslations('demoRequests');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function markHandled() {
    setBusy(true);
    setError(false);
    try {
      const res = await fetch(`/api/platform/demo-requests/${id}/handled`, {
        method: 'POST',
        credentials: 'same-origin',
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
    <div>
      {error && <Alert tone="error">{t('error')}</Alert>}
      <Button variant="secondary" disabled={busy} onClick={() => void markHandled()}>
        {t('markHandled')}
      </Button>
    </div>
  );
}
