'use client';

import { Alert, Button, TextField } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { prepareAntispam, takeAntispam } from '../../../lib/antispam';

const CODE = /^SZ-\d{4}-\d{6}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function HaveCodeForm({ slug }: { slug: string }) {
  const t = useTranslations('haveCode');
  const [errors, setErrors] = useState<{ code?: true; email?: true }>({});
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const doneRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    prepareAntispam();
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const code = String(f.get('code') ?? '').trim();
    const email = String(f.get('email') ?? '').trim();
    const found = {
      ...(CODE.test(code) ? {} : { code: true as const }),
      ...(EMAIL.test(email) ? {} : { email: true as const }),
    };
    setErrors(found);
    if (found.code || found.email) return;

    setState('sending');
    try {
      const res = await fetch(`/api/public/institutions/${slug}/tracking-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, email, altcha: await takeAntispam() }),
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
        {state === 'error' && <Alert tone="error">{t('errors.unknown')}</Alert>}
      </div>
      <TextField
        label={t('code')}
        hint={t('codeHint')}
        name="code"
        autoCapitalize="characters"
        autoComplete="off"
        error={errors.code ? t('errors.code') : undefined}
      />
      <TextField
        label={t('email')}
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        error={errors.email ? t('errors.email') : undefined}
      />
      <Button type="submit" size="large" block disabled={state === 'sending'}>
        {state === 'sending' ? t('sending') : t('submit')}
      </Button>
    </form>
  );
}
