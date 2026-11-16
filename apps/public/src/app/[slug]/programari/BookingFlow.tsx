'use client';

import { Alert, Button, Card, TextField } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { prepareAntispam, takeAntispam } from '../../../lib/antispam';
import { formatWhen, SlotPicker } from './SlotPicker';
import { WaitlistForm } from './WaitlistForm';

export interface PublicService {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  bring: string[];
  requiresApproval: boolean;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^[0-9 +().-]{6,30}$/;

type Errors = Partial<Record<'name' | 'email' | 'phone', string>>;

/** Programarea în trei pași: serviciul, ziua și ora, datele cetățeanului. */
export function BookingFlow({
  slug,
  services,
  initialServiceId,
}: {
  slug: string;
  services: PublicService[];
  /** Serviciul ales deja (ex. din emailul „s-a eliberat o oră”). */
  initialServiceId?: string;
}) {
  const t = useTranslations('appointments');
  const [service, setService] = useState<PublicService | null>(
    services.find((s) => s.id === initialServiceId) ??
      (services.length === 1 ? services[0]! : null),
  );
  const [slot, setSlot] = useState<string | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<{ code: string; email: string; minutes: number } | null>(null);
  const [pickerKey, setPickerKey] = useState(0);
  const timeRef = useRef<HTMLHeadingElement>(null);
  const detailsRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    prepareAntispam();
  }, []);

  function chooseService(s: PublicService) {
    setService(s);
    setSlot(null);
    requestAnimationFrame(() => timeRef.current?.focus());
  }

  function chooseSlot(startsAt: string) {
    setSlot(startsAt);
    requestAnimationFrame(() => detailsRef.current?.focus());
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!service || !slot) return;
    const f = new FormData(e.currentTarget);
    const name = String(f.get('name') ?? '').trim();
    const email = String(f.get('email') ?? '').trim();
    const phone = String(f.get('phone') ?? '').trim();
    const next: Errors = {};
    if (name.length < 2) next.name = t('errorName');
    if (!EMAIL.test(email)) next.email = t('errorEmail');
    if (phone && !PHONE.test(phone)) next.phone = t('errorPhone');
    setErrors(next);
    setError(null);
    if (Object.keys(next).length) return;

    setSending(true);
    try {
      const res = await fetch(`/api/public/institutions/${slug}/appointments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceId: service.id,
          startsAt: slot,
          name,
          email,
          phone,
          note: String(f.get('note') ?? ''),
          website: String(f.get('website') ?? ''),
          altcha: await takeAntispam(),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        code?: string;
        holdMinutes?: number;
        contact?: string | null;
      };
      if (res.status === 201 && body.code) {
        setDone({ code: body.code, email, minutes: body.holdMinutes ?? 30 });
      } else if (body.code === 'slot_taken') {
        setSlot(null);
        setPickerKey((k) => k + 1);
        setError(t('errorSlotTaken'));
      } else if (body.code === 'already_booked' || body.code === 'too_many_active') {
        const text = t(body.code === 'already_booked' ? 'errorAlreadyBooked' : 'errorTooMany');
        setError(body.contact ? `${text} ${t('errorContact', { contact: body.contact })}` : text);
      } else {
        setError(t('errorUnknown'));
      }
    } catch {
      setError(t('errorUnknown'));
    } finally {
      setSending(false);
      requestAnimationFrame(() => (doneRef.current ?? errorRef.current)?.focus());
    }
  }

  if (done) {
    return (
      <div ref={doneRef} tabIndex={-1} className="stack">
        <Card className="stack appointment-sent">
          <h2>{t('sentTitle')}</h2>
          <p>{t('sentText', { email: done.email, minutes: done.minutes })}</p>
          <p>
            <strong>{t('sentCode', { code: done.code })}</strong>
          </p>
          <p className="muted">{t('sentSpam')}</p>
        </Card>
      </div>
    );
  }

  return (
    <div className="stack booking">
      <section className="stack" aria-labelledby="pas-serviciu">
        <h2 id="pas-serviciu">{t('stepService')}</h2>
        {service ? (
          <Card className="service-card service-card--chosen">
            <ServiceInfo service={service} />
            {services.length > 1 && (
              <Button variant="secondary" onClick={() => setService(null)}>
                {t('change')}
              </Button>
            )}
          </Card>
        ) : (
          <ul className="service-list">
            {services.map((s) => (
              <li key={s.id}>
                <Card className="service-card">
                  <ServiceInfo service={s} />
                  <Button
                    onClick={() => chooseService(s)}
                    aria-label={`${t('chooseService')}: ${s.name}`}
                  >
                    {t('chooseService')}
                  </Button>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      {service && (
        <section className="stack" aria-labelledby="pas-ora">
          <h2 id="pas-ora" ref={timeRef} tabIndex={-1}>
            {t('stepTime')}
          </h2>
          <SlotPicker
            key={`${service.id}-${pickerKey}`}
            slug={slug}
            serviceId={service.id}
            selected={slot}
            onSelect={chooseSlot}
          />
          {!slot && <WaitlistForm key={service.id} slug={slug} serviceId={service.id} />}
        </section>
      )}

      {error && (
        <div ref={errorRef} tabIndex={-1}>
          <Alert tone="error">{error}</Alert>
        </div>
      )}

      {service && slot && (
        <section className="stack" aria-labelledby="pas-date">
          <h2 id="pas-date" ref={detailsRef} tabIndex={-1}>
            {t('stepDetails')}
          </h2>
          <p className="appointment-chosen">{t('chosen', { when: formatWhen(slot) })}</p>
          <form method="post" className="stack" onSubmit={submit} noValidate>
            <TextField
              label={t('name')}
              name="name"
              autoComplete="name"
              maxLength={120}
              error={errors.name}
            />
            <TextField
              label={t('email')}
              hint={t('emailHint')}
              name="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              maxLength={254}
              error={errors.email}
            />
            <TextField
              label={t('phone')}
              hint={t('phoneHint')}
              name="phone"
              type="tel"
              autoComplete="tel"
              inputMode="tel"
              maxLength={30}
              error={errors.phone}
            />
            <TextField label={t('note')} hint={t('noteHint')} name="note" maxLength={500} />
            {/* Câmp-capcană: ascuns pentru oameni, completat de roboți. */}
            <div className="hp-field" aria-hidden="true">
              <label htmlFor="website">Website</label>
              <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" />
            </div>
            <Button type="submit" size="large" block disabled={sending}>
              {sending ? t('sending') : t('submit')}
            </Button>
          </form>
        </section>
      )}
    </div>
  );
}

function ServiceInfo({ service }: { service: PublicService }) {
  const t = useTranslations('appointments');
  return (
    <div className="stack service-card__info">
      <h3>{service.name}</h3>
      {service.description && <p className="muted">{service.description}</p>}
      <p className="small muted">
        {t('duration', { count: service.durationMinutes })}
        {service.requiresApproval && <> · {t('withApproval')}</>}
      </p>
      {service.bring.length > 0 && (
        <div>
          <p className="small">
            <strong>{t('bring')}</strong>
          </p>
          <ul className="bring-list">
            {service.bring.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
