'use client';

import { Alert, Button, Card, TextField } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';

interface Props {
  /** Codul confirmă trimiterea unei sesizări noi sau susținerea uneia existente. */
  purpose: 'report' | 'support';
  email: string;
  busy: boolean;
  /** Mesaj de eroare deja tradus (sau null). */
  error: string | null;
  /** Mesaj informativ (ex. „Ți-am trimis un cod nou”). */
  info: string | null;
  onConfirm: (code: string) => void;
  onResend: () => void;
  onChangeEmail: () => void;
}

/** Pasul „Confirmă adresa de email”: codul de 6 cifre primit pe email. */
export function CodeStep({
  purpose,
  email,
  busy,
  error,
  info,
  onConfirm,
  onResend,
  onChangeEmail,
}: Props) {
  const t = useTranslations('form.code');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [formatError, setFormatError] = useState(false);

  // Focus pe titlu: cititorul de ecran anunță pasul nou, iar pe telefon pagina urcă sus.
  useEffect(() => {
    headingRef.current?.focus();
    window.scrollTo({ top: 0 });
  }, []);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code') ?? '').replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) {
      setFormatError(true);
      return;
    }
    setFormatError(false);
    onConfirm(code);
  }

  return (
    <Card className="stack code-step">
      <h2 ref={headingRef} tabIndex={-1} className="code-step__title">
        {t('title')}
      </h2>
      <p>{t(purpose === 'support' ? 'introSupport' : 'intro', { email })}</p>
      {error && <Alert tone="error">{error}</Alert>}
      {info && !error && <Alert tone="info">{info}</Alert>}
      <form method="post" className="stack" onSubmit={submit} noValidate>
        <TextField
          label={t('label')}
          hint={t('hint')}
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          error={formatError ? t('format') : undefined}
        />
        <Button type="submit" size="large" block disabled={busy}>
          {busy ? t('sending') : t(purpose === 'support' ? 'submitSupport' : 'submit')}
        </Button>
      </form>
      <div className="code-step__links">
        <button type="button" className="link-button" onClick={onResend} disabled={busy}>
          {t('resend')}
        </button>
        <button type="button" className="link-button" onClick={onChangeEmail} disabled={busy}>
          {t('changeEmail')}
        </button>
      </div>
    </Card>
  );
}
