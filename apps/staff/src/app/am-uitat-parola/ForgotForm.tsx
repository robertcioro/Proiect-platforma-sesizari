'use client';

import { Alert, Button, TextField } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** „Am uitat parola”: răspunsul e mereu același (nu dezvăluie dacă emailul are cont). */
export function ForgotForm() {
  const t = useTranslations('passwordReset');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<'email' | 'unknown' | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get('email') ?? '').trim();
    if (!EMAIL.test(email)) {
      setError('email');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (res.ok) setDone(true);
      else setError('unknown');
    } catch {
      setError('unknown');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div role="status">
        <Alert>{t('sent')}</Alert>
      </div>
    );
  }
  return (
    <form method="post" className="stack" onSubmit={submit} noValidate>
      {error === 'unknown' && <Alert tone="error">{t('error')}</Alert>}
      <TextField
        label={t('email')}
        name="email"
        type="email"
        autoComplete="email"
        required
        error={error === 'email' ? t('emailInvalid') : undefined}
      />
      <Button type="submit" size="large" block disabled={busy}>
        {busy ? t('sending') : t('send')}
      </Button>
    </form>
  );
}
