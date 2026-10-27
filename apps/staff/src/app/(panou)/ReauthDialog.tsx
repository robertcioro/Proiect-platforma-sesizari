'use client';

import { Alert, Button, TextField } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { PasskeyError, signWithPasskey } from '../../lib/passkey';
import { setReauthHandler, type ReauthMethod } from '../../lib/reauth';

type Pending = { methods: ReauthMethod[]; resolve: (ok: boolean) => void };

/**
 * Fereastra „Confirmă că ești tu”: apare singură când o acțiune periculoasă o cere (vezi
 * lib/reauth.ts). Codul de 6 cifre sau cheia de securitate; după confirmare, acțiunea continuă.
 */
export function ReauthDialog() {
  const t = useTranslations('reauth');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReauthHandler(
      (methods) =>
        new Promise<boolean>((resolve) => {
          setError(null);
          setPending({ methods, resolve });
        }),
    );
    return () => setReauthHandler(null);
  }, []);

  useEffect(() => {
    if (pending && !dialogRef.current?.open) dialogRef.current?.showModal();
  }, [pending]);

  function finish(ok: boolean) {
    pending?.resolve(ok);
    setPending(null);
    dialogRef.current?.close();
  }

  async function onCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code') ?? '').replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) {
      setError(t('codeFormat'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/reauth', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      if (res.ok) return finish(true);
      setError(res.status === 429 ? t('rateLimited') : t('invalidCode'));
    } catch {
      setError(t('failed'));
    } finally {
      setBusy(false);
    }
  }

  async function onPasskey() {
    setBusy(true);
    setError(null);
    try {
      const res = await signWithPasskey('/auth/reauth/passkey');
      if (res.ok) return finish(true);
      setError(t('passkeyFailed'));
    } catch (e) {
      setError(
        e instanceof PasskeyError && e.key === 'unsupported'
          ? t('passkeyUnsupported')
          : e instanceof PasskeyError && e.key === 'cancelled'
            ? t('passkeyCancelled')
            : t('passkeyFailed'),
      );
    } finally {
      setBusy(false);
    }
  }

  const methods = pending?.methods ?? [];
  return (
    <dialog
      ref={dialogRef}
      className="reauth"
      aria-labelledby="reauth-title"
      onCancel={(e) => {
        e.preventDefault();
        finish(false);
      }}
    >
      {pending && (
        <div className="stack">
          <h2 id="reauth-title">{t('title')}</h2>
          <p className="muted">{t('intro')}</p>
          {error && <Alert tone="error">{error}</Alert>}
          {methods.includes('passkey') && (
            <Button size="large" block onClick={() => void onPasskey()} disabled={busy}>
              {t('usePasskey')}
            </Button>
          )}
          {methods.includes('totp') && (
            <form method="post" className="stack" onSubmit={onCode} noValidate>
              <TextField
                label={t('code')}
                hint={t('codeHint')}
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={7}
                autoFocus={!methods.includes('passkey')}
                required
              />
              <Button
                type="submit"
                variant={methods.includes('passkey') ? 'secondary' : 'primary'}
                block
                disabled={busy}
              >
                {busy ? t('checking') : t('confirm')}
              </Button>
            </form>
          )}
          <Button variant="secondary" onClick={() => finish(false)} disabled={busy}>
            {t('cancel')}
          </Button>
        </div>
      )}
    </dialog>
  );
}
