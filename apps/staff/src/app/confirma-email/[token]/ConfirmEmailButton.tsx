'use client';

import { Alert, Button } from '@sesizo/ui';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';

/** „Confirmă adresa nouă”: abia acum se schimbă emailul contului. */
export function ConfirmEmailButton({ token }: { token: string }) {
  const t = useTranslations('emailChange');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const messageRef = useRef<HTMLDivElement>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/auth/email-change/${token}`, {
        method: 'POST',
        credentials: 'same-origin',
      });
      const body = (await res.json().catch(() => ({}))) as { code?: string; email?: string };
      if (res.ok && body.email) setDone(body.email);
      else
        setError(
          body.code === 'email_taken'
            ? t('taken')
            : body.code === 'email_change_invalid'
              ? t('invalidText')
              : t('error'),
        );
    } catch {
      setError(t('error'));
    } finally {
      setBusy(false);
      requestAnimationFrame(() => messageRef.current?.focus());
    }
  }

  if (done) {
    return (
      <div ref={messageRef} tabIndex={-1} className="stack">
        <Alert>
          <strong>{t('doneTitle')}</strong> {t('doneText', { email: done })}
        </Alert>
        <Link href="/login" className="ui-button ui-button--primary">
          {t('toLogin')}
        </Link>
      </div>
    );
  }
  return (
    <form method="post" onSubmit={submit} className="stack">
      <div ref={messageRef} tabIndex={-1}>
        {error && <Alert tone="error">{error}</Alert>}
      </div>
      <Button type="submit" disabled={busy}>
        {busy ? t('confirming') : t('confirm')}
      </Button>
    </form>
  );
}
