'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { prepareAntispam, takeAntispam } from '../lib/antispam';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[0-9 ().-]{6,30}$/;

const ORG_TYPES = ['public', 'association', 'business', 'other'] as const;

type Field = 'orgType' | 'name' | 'organization' | 'email' | 'phone' | 'consent';
type State = 'idle' | 'sending' | 'done' | 'error' | 'limit';

/** „Cere o demonstrație”: cererea se salvează în platformă și ajunge pe email la echipă. */
export function ContactForm() {
  const t = useTranslations('contact.form');
  const [errors, setErrors] = useState<Partial<Record<Field, boolean>>>({});
  const [state, setState] = useState<State>('idle');
  const statusRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    prepareAntispam();
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const value = (k: string) => String(data.get(k) ?? '').trim();
    const body = {
      orgType: value('orgType'),
      name: value('name'),
      organization: value('organization'),
      email: value('email'),
      phone: value('phone'),
      message: value('message'),
      consent: data.get('consent') === 'on',
      website: value('website'),
    };
    const found: Partial<Record<Field, boolean>> = {
      orgType: !(ORG_TYPES as readonly string[]).includes(body.orgType),
      name: body.name.length < 2,
      organization: body.organization.length < 2,
      email: !EMAIL.test(body.email),
      phone: body.phone !== '' && !PHONE.test(body.phone),
      consent: !body.consent,
    };
    setErrors(found);
    const first = (Object.keys(found) as Field[]).find((k) => found[k]);
    if (first) {
      form.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      return;
    }

    setState('sending');
    let next: State;
    try {
      const res = await fetch('/api/public/demo-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, altcha: await takeAntispam() }),
      });
      next = res.status === 202 ? 'done' : res.status === 429 ? 'limit' : 'error';
    } catch {
      next = 'error';
    }
    setState(next);
    if (next === 'done') formRef.current?.reset();
    requestAnimationFrame(() => statusRef.current?.focus());
  }

  const describe = (k: Field) => (errors[k] ? `cerere-${k}-eroare` : undefined);
  const error = (k: Field) =>
    errors[k] ? (
      <p id={`cerere-${k}-eroare`} className="form-error">
        {t(`errors.${k}`)}
      </p>
    ) : null;

  if (state === 'done') {
    return (
      <div ref={statusRef} tabIndex={-1} className="demo-form demo-form--done" role="status">
        <h3>{t('doneTitle')}</h3>
        <p>{t('doneText')}</p>
      </div>
    );
  }

  return (
    <form ref={formRef} method="post" className="demo-form" onSubmit={submit} noValidate>
      <div ref={statusRef} tabIndex={-1}>
        {(state === 'error' || state === 'limit') && (
          <p className="form-alert" role="alert">
            {t(state === 'limit' ? 'limit' : 'error')}
          </p>
        )}
      </div>

      <fieldset
        className="org-type"
        aria-invalid={errors.orgType || undefined}
        aria-describedby={describe('orgType')}
      >
        <legend className="field-label">{t('orgType')}</legend>
        <div className="org-type__options">
          {ORG_TYPES.map((type) => (
            <label key={type} className="org-type__option">
              <input type="radio" name="orgType" value={type} required />
              {t(`orgTypes.${type}`)}
            </label>
          ))}
        </div>
      </fieldset>
      {error('orgType')}

      <label htmlFor="cerere-name" className="field-label">
        {t('name')}
      </label>
      <input
        id="cerere-name"
        name="name"
        className="text-input"
        autoComplete="name"
        maxLength={120}
        required
        aria-invalid={errors.name || undefined}
        aria-describedby={describe('name')}
      />
      {error('name')}

      <label htmlFor="cerere-organization" className="field-label">
        {t('organization')}
      </label>
      <input
        id="cerere-organization"
        name="organization"
        className="text-input"
        autoComplete="organization"
        maxLength={160}
        required
        aria-invalid={errors.organization || undefined}
        aria-describedby={describe('organization')}
      />
      {error('organization')}

      <div className="demo-form__row">
        <div>
          <label htmlFor="cerere-email" className="field-label">
            {t('email')}
          </label>
          <input
            id="cerere-email"
            name="email"
            type="email"
            inputMode="email"
            className="text-input"
            autoComplete="email"
            maxLength={254}
            required
            aria-invalid={errors.email || undefined}
            aria-describedby={describe('email')}
          />
          {error('email')}
        </div>
        <div>
          <label htmlFor="cerere-phone" className="field-label">
            {t('phone')} <span className="field-optional">{t('optional')}</span>
          </label>
          <input
            id="cerere-phone"
            name="phone"
            type="tel"
            inputMode="tel"
            className="text-input"
            autoComplete="tel"
            maxLength={30}
            aria-invalid={errors.phone || undefined}
            aria-describedby={describe('phone')}
          />
          {error('phone')}
        </div>
      </div>

      <label htmlFor="cerere-message" className="field-label">
        {t('message')} <span className="field-optional">{t('optional')}</span>
      </label>
      <textarea
        id="cerere-message"
        name="message"
        className="text-input demo-form__message"
        rows={4}
        maxLength={2000}
        placeholder={t('messagePlaceholder')}
      />

      {/* Câmp-capcană: ascuns pentru oameni (și cititoare de ecran), completat doar de roboți. */}
      <div className="hp" aria-hidden="true">
        <label htmlFor="cerere-website">Website</label>
        <input id="cerere-website" name="website" tabIndex={-1} autoComplete="off" />
      </div>

      <div className="consent">
        <input
          id="cerere-consent"
          name="consent"
          type="checkbox"
          required
          aria-invalid={errors.consent || undefined}
          aria-describedby={describe('consent')}
        />
        <label htmlFor="cerere-consent">
          {t.rich('consent', {
            link: (chunks) => (
              <a href="/confidentialitate" target="_blank" rel="noopener">
                {chunks}
              </a>
            ),
          })}
        </label>
      </div>
      {error('consent')}

      <button
        type="submit"
        className="btn btn--primary demo-form__submit"
        disabled={state === 'sending'}
      >
        {t(state === 'sending' ? 'sending' : 'submit')}
      </button>
    </form>
  );
}
