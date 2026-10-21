'use client';

import { Alert, Button, TextField } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { prepareAntispam, takeAntispam } from '../../../lib/antispam';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Cererea linkului „Sesizările mele” (pe email). Mesajul e același, fie că adresa are sesizări, fie că nu. */
export function MyReportsForm({ slug }: { slug: string }) {
  const t = useTranslations('myReports');
  const [emailError, setEmailError] = useState(false);
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const doneRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    prepareAntispam();
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get('email') ?? '').trim();
    const invalid = !EMAIL.test(email);
    setEmailError(invalid);
    if (invalid) return;

    setState('sending');
    try {
      const res = await fetch(`/api/public/institutions/${slug}/my-reports-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, altcha: await takeAntispam() }),
      });
      setState(res.status === 202 ? 'done' : 'error');
    } catch {
      setState('error');
    }
    requestAnimationFrame(() => doneRef.current?.focus());
  }

  return (
    <form method="post" className="stack" onSubmit={submit} noValidate>
      <div ref={doneRef} tabIndex={-1}>
        {state === 'done' && <Alert tone="info">{t('done')}</Alert>}
        {state === 'error' && <Alert tone="error">{t('errorUnknown')}</Alert>}
      </div>
      <TextField
        label={t('email')}
        hint={t('emailHint')}
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        error={emailError ? t('errorEmail') : undefined}
      />
      <Button type="submit" size="large" block disabled={state === 'sending'}>
        {state === 'sending' ? t('sending') : t('submit')}
      </Button>
    </form>
  );
}
