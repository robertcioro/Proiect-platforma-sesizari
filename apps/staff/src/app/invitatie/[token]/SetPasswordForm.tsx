'use client';

import { Alert, Button, TextField } from '@sesizo/ui';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';

const KNOWN = [
  'password_too_short',
  'password_too_long',
  'password_common',
  'password_contains_personal',
  'password_too_simple',
  'invitation_invalid',
];

export function SetPasswordForm({
  token,
  purpose = 'invite',
}: {
  token: string;
  /** „reset” = „Am uitat parola” (alt mesaj la final). */
  purpose?: 'invite' | 'reset';
}) {
  const t = useTranslations('invitation');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const password = String(f.get('password') ?? '');
    if (password !== String(f.get('confirm') ?? '')) {
      setError('mismatch');
      requestAnimationFrame(() => errorRef.current?.focus());
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/auth/invitations/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      if (res.ok) {
        setDone(true);
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      setError(body.code && KNOWN.includes(body.code) ? body.code : 'unknown');
    } catch {
      setError('unknown');
    } finally {
      setBusy(false);
    }
    requestAnimationFrame(() => errorRef.current?.focus());
  }

  if (done) {
    return (
      <div className="stack" role="status">
        <h2>{t(purpose === 'reset' ? 'resetDoneTitle' : 'doneTitle')}</h2>
        <p>{t(purpose === 'reset' ? 'resetDoneText' : 'doneText')}</p>
        <Link
          href="/login"
          className="ui-button ui-button--primary ui-button--large ui-button--block"
        >
          {t('goToLogin')}
        </Link>
      </div>
    );
  }

  return (
    <form method="post" className="stack" onSubmit={submit} noValidate>
      <div>
        <p className="admin-form__title">{t('rulesTitle')}</p>
        <ul className="muted">
          <li>{t('ruleLength')}</li>
          <li>{t('ruleCommon')}</li>
          <li>{t('rulePersonal')}</li>
        </ul>
      </div>
      <div ref={errorRef} tabIndex={-1}>
        {error && <Alert tone="error">{t(`errors.${error}`)}</Alert>}
      </div>
      <TextField
        label={t('password')}
        name="password"
        type="password"
        autoComplete="new-password"
        required
        minLength={12}
      />
      <TextField
        label={t('confirm')}
        name="confirm"
        type="password"
        autoComplete="new-password"
        required
      />
      <Button type="submit" size="large" block disabled={busy}>
        {busy ? t('saving') : t('submit')}
      </Button>
    </form>
  );
}
