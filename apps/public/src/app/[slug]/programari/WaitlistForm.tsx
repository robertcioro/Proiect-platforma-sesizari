'use client';

import { Alert, Button, Card, TextField } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';
import { takeAntispam } from '../../../lib/antispam';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * „Anunță-mă dacă se eliberează o oră mai devreme”: emailul pe lista de așteptare a serviciului.
 * Răspunsul e mereu același (confirmarea vine pe email), ca să nu dezvăluim cine e deja înscris.
 */
export function WaitlistForm({ slug, serviceId }: { slug: string; serviceId: string }) {
  const t = useTranslations('appointments');
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<{ email: string; days: number } | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get('email') ?? '').trim();
    setError(null);
    if (!EMAIL.test(email)) {
      setFieldError(t('errorEmail'));
      return;
    }
    setFieldError(undefined);
    setSending(true);
    try {
      const res = await fetch(`/api/public/institutions/${slug}/appointments/waitlist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceId,
          email,
          website: String(f.get('website') ?? ''),
          altcha: await takeAntispam(),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { days?: number };
      if (res.status === 202) setDone({ email, days: body.days ?? 30 });
      else setError(t('waitlistError'));
    } catch {
      setError(t('waitlistError'));
    } finally {
      setSending(false);
      requestAnimationFrame(() => resultRef.current?.focus());
    }
  }

  if (done) {
    return (
      <div ref={resultRef} tabIndex={-1}>
        <Alert tone="info">{t('waitlistSent', done)}</Alert>
      </div>
    );
  }

  if (!open) {
    return (
      <div>
        <Button
          variant="secondary"
          onClick={() => {
            setOpen(true);
            requestAnimationFrame(() => titleRef.current?.focus());
          }}
        >
          {t('waitlistOpen')}
        </Button>
      </div>
    );
  }

  return (
    <Card className="stack">
      <h3 ref={titleRef} tabIndex={-1}>
        {t('waitlistTitle')}
      </h3>
      <p className="muted">{t('waitlistText')}</p>
      {error && (
        <div ref={resultRef} tabIndex={-1}>
          <Alert tone="error">{error}</Alert>
        </div>
      )}
      <form method="post" className="stack" onSubmit={submit} noValidate>
        <TextField
          label={t('email')}
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          maxLength={254}
          error={fieldError}
        />
        {/* Câmp-capcană: ascuns pentru oameni, completat de roboți. */}
        <div className="hp-field" aria-hidden="true">
          <label htmlFor="waitlist-website">Website</label>
          <input
            id="waitlist-website"
            name="website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
          />
        </div>
        <Button type="submit" disabled={sending}>
          {sending ? t('sending') : t('waitlistSubmit')}
        </Button>
      </form>
    </Card>
  );
}
