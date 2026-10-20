'use client';

import { Alert, Button, Card, TextField } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';

const KNOWN = [
  'wrong_password',
  'password_same',
  'password_too_short',
  'password_too_long',
  'password_common',
  'password_contains_personal',
  'password_too_simple',
];

/** „Schimbă parola”: parola actuală + cea nouă (de două ori). */
export function ChangePasswordForm() {
  const t = useTranslations('account');
  const ti = useTranslations('invitation');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const messageRef = useRef<HTMLDivElement>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const newPassword = String(f.get('newPassword') ?? '');
    setDone(false);
    if (newPassword !== String(f.get('confirm') ?? '')) {
      setError('mismatch');
      requestAnimationFrame(() => messageRef.current?.focus());
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/password', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: f.get('currentPassword'), newPassword }),
      });
      if (res.ok) {
        form.reset();
        setDone(true);
      } else {
        const body = (await res.json().catch(() => ({}))) as { code?: string };
        setError(body.code && KNOWN.includes(body.code) ? body.code : 'unknown');
      }
    } catch {
      setError('unknown');
    } finally {
      setBusy(false);
      requestAnimationFrame(() => messageRef.current?.focus());
    }
  }

  const errorText = (code: string) =>
    code === 'wrong_password' || code === 'password_same' || code === 'unknown'
      ? t(`errors.${code}`)
      : ti(`errors.${code}`);

  return (
    <Card className="stack">
      <h2 className="admin-form__title">{t('changeTitle')}</h2>
      <div ref={messageRef} tabIndex={-1}>
        {error && <Alert tone="error">{errorText(error)}</Alert>}
        {done && <Alert>{t('changed')}</Alert>}
      </div>
      <form method="post" className="admin-form" onSubmit={submit} noValidate>
        <TextField
          label={t('currentPassword')}
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          required
        />
        <TextField
          label={t('newPassword')}
          hint={t('rules')}
          name="newPassword"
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
        <div className="admin-form__actions">
          <Button type="submit" disabled={busy}>
            {busy ? t('saving') : t('save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
