'use client';

import { Alert, Button, Card, TextField } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';

export interface NearbyReport {
  code: string;
  title: string;
  status: 'new' | 'validated' | 'assigned' | 'in_progress';
  distanceM: number;
  createdAt: string;
  supporters: number;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const dateFmt = new Intl.DateTimeFormat('ro-RO', {
  timeZone: 'Europe/Bucharest',
  day: 'numeric',
  month: 'long',
});

/**
 * „Poate a fost deja semnalată”: sesizări deschise, din aceeași categorie, foarte aproape.
 * Cetățeanul poate susține una dintre ele în loc să trimită o sesizare nouă (nu e obligat).
 */
export function NearbyReports({
  items,
  onSupport,
}: {
  items: NearbyReport[];
  onSupport: (item: NearbyReport) => void;
}) {
  const t = useTranslations('form.nearby');
  const ts = useTranslations('statuses');
  // Anunțul scurt pentru cititorul de ecran stă mereu în pagină; lista apare doar când există potriviri.
  return (
    <>
      <p role="status" className="ui-visually-hidden">
        {items.length > 0 ? t('announce', { count: items.length }) : ''}
      </p>
      {items.length > 0 && (
        <section className="nearby" aria-labelledby="nearby-titlu">
          <h2 id="nearby-titlu" className="nearby__title">
            {t('title')}
          </h2>
          <p>{t('intro', { count: items.length })}</p>
          <ul className="nearby__list">
            {items.map((r) => (
              <li key={r.code} className="nearby__item">
                <p className="nearby__item-title">{r.title}</p>
                <p className="muted">
                  {t('meta', {
                    distance: r.distanceM,
                    status: ts(r.status),
                    date: dateFmt.format(new Date(r.createdAt)),
                  })}
                  {r.supporters > 0 && <> · {t('supporters', { count: r.supporters })}</>}
                </p>
                <Button variant="secondary" block onClick={() => onSupport(r)}>
                  {t('support')}
                  <span className="ui-visually-hidden"> ({r.code})</span>
                </Button>
              </li>
            ))}
          </ul>
          <p className="muted">{t('notSame')}</p>
        </section>
      )}
    </>
  );
}

/** Pasul „Susține sesizarea”: emailul pe care se trimite codul de confirmare. */
export function SupportEmailStep({
  item,
  busy,
  error,
  defaultEmail,
  onSubmit,
  onBack,
  backLabel = 'back',
}: {
  /** Fără distanță când cetățeanul vine de pe harta publică (nu a ales un loc). */
  item: { title: string; distanceM?: number };
  busy: boolean;
  error: string | null;
  defaultEmail: string;
  onSubmit: (email: string) => void;
  onBack: () => void;
  /** Textul butonului de întoarcere: la formular sau la hartă. */
  backLabel?: 'back' | 'backToMap';
}) {
  const t = useTranslations('form.nearby');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [invalid, setInvalid] = useState(false);

  // Focus pe titlu: cititorul de ecran anunță pasul nou, iar pe telefon pagina urcă sus.
  useEffect(() => {
    headingRef.current?.focus();
    window.scrollTo({ top: 0 });
  }, []);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get('email') ?? '')
      .trim()
      .toLowerCase();
    if (!EMAIL.test(email)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    onSubmit(email);
  }

  return (
    <Card className="stack code-step">
      <h2 ref={headingRef} tabIndex={-1} className="code-step__title">
        {t('stepTitle')}
      </h2>
      <p>
        <strong>{item.title}</strong>
        {item.distanceM !== undefined && <> · {t('distance', { distance: item.distanceM })}</>}
      </p>
      <p>{t('stepIntro')}</p>
      {error && <Alert tone="error">{error}</Alert>}
      <form method="post" className="stack" onSubmit={submit} noValidate>
        <TextField
          label={t('email')}
          hint={t('emailHint')}
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          defaultValue={defaultEmail}
          error={invalid ? t('emailInvalid') : undefined}
        />
        <Button type="submit" size="large" block disabled={busy}>
          {busy ? t('sending') : t('sendCode')}
        </Button>
      </form>
      <div className="code-step__links">
        <button type="button" className="link-button" onClick={onBack} disabled={busy}>
          {t(backLabel)}
        </button>
      </div>
    </Card>
  );
}

/** După „Mă afectează și pe mine”: verifică emailul și apasă „Confirmă susținerea”. */
export function SupportSent({
  email,
  onBack,
  backLabel = 'back',
}: {
  email: string;
  onBack: () => void;
  backLabel?: 'back' | 'backToMap';
}) {
  const t = useTranslations('form.nearby');
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
    window.scrollTo({ top: 0 });
  }, []);

  return (
    <Card className="stack code-step">
      <h2 ref={headingRef} tabIndex={-1} className="code-step__title">
        {t('sentTitle')}
      </h2>
      <p>{t('sentText', { email })}</p>
      <p className="muted">{t('sentHint')}</p>
      <div className="code-step__links">
        <button type="button" className="link-button" onClick={onBack}>
          {t(backLabel)}
        </button>
      </div>
    </Card>
  );
}
