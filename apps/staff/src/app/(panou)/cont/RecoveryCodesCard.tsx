'use client';

import { Alert, Button, Card } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { apiFetch } from '../../../lib/reauth';
import { RecoveryCodesList } from '../../RecoveryCodes';

const LOW = 2;

/**
 * „Coduri de recuperare”: câte au rămas și generarea altora noi (cere confirmarea identității,
 * dacă ultima e mai veche de câteva minute). Codurile noi se văd o singură dată.
 */
export function RecoveryCodesCard({ email, passkeyOnly }: { email: string; passkeyOnly: boolean }) {
  const t = useTranslations('recovery');
  const [status, setStatus] = useState<{ remaining: number; total: number } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    void apiFetch('/api/auth/recovery-codes', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((s: { remaining: number; total: number } | null) => setStatus(s))
      .catch(() => setStatus(null));
  }, []);

  async function generate() {
    if (status?.remaining && !window.confirm(t('generateConfirm'))) return;
    setBusy(true);
    setError(false);
    try {
      const res = await apiFetch('/api/auth/recovery-codes', { method: 'POST' });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { codes: string[] };
      setCodes(body.codes);
      setStatus({ remaining: body.codes.length, total: body.codes.length });
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="stack">
      <h2>{t('title')}</h2>
      {passkeyOnly ? (
        <p className="muted">{t('passkeyOnly')}</p>
      ) : (
        <>
          <p className="muted">{t('intro')}</p>
          {status && (
            <p>
              {status.remaining > 0
                ? t('remaining', { remaining: status.remaining, total: status.total })
                : t('none')}
            </p>
          )}
          {status && status.remaining > 0 && status.remaining <= LOW && !codes && (
            <Alert tone="error">{t('low')}</Alert>
          )}
          {error && <Alert tone="error">{t('failed')}</Alert>}
          {codes && (
            <>
              <Alert tone="info">{t('generated')}</Alert>
              <RecoveryCodesList codes={codes} email={email} />
            </>
          )}
          <div>
            <Button
              variant={codes ? 'secondary' : 'primary'}
              onClick={() => void generate()}
              disabled={busy}
            >
              {t('generate')}
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}
