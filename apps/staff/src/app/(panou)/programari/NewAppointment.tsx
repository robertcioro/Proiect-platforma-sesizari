'use client';

import { Alert, Button, Card } from '@sesizo/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { useAdminAction } from '../../../lib/admin-client';
import { apiFetch } from '../../../lib/reauth';
import { longDay, time } from './format';

/**
 * Programarea făcută de funcționar pentru cine sună sau vine la ghișeu: serviciul, ziua, una
 * dintre orele libere, apoi numele și telefonul (emailul e opțional).
 */
export function NewAppointment({
  services,
  day: initialDay,
}: {
  services: Array<{ id: string; name: string }>;
  day: string;
}) {
  const t = useTranslations('appointments');
  const router = useRouter();
  const { run, busy, error, setError } = useAdminAction();
  const [open, setOpen] = useState(false);
  const [serviceId, setServiceId] = useState(services[0]?.id ?? '');
  const [day, setDay] = useState(initialDay);
  const [slots, setSlots] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function load(service: string, d: string) {
    setServiceId(service);
    setDay(d);
    setSlots(null);
    setChosen(null);
    setFailed(false);
    if (!service || !d) return;
    try {
      const res = await apiFetch(
        `/api/staff/appointments/services/${service}/slots?from=${d}&days=1`,
        { credentials: 'same-origin', cache: 'no-store' },
      );
      if (!res.ok) throw new Error(String(res.status));
      const list = (await res.json()) as Array<{ day: string; slots: Array<{ startsAt: string }> }>;
      setSlots(list[0]?.day === d ? list[0].slots.map((s) => s.startsAt) : []);
    } catch {
      setFailed(true);
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setNotice(null);
    if (!chosen) {
      setError(t('newChooseSlot'));
      return;
    }
    const f = new FormData(e.currentTarget);
    const text = (k: string) => String(f.get(k) ?? '').trim();
    if (!text('phone') && !text('email')) {
      setError(t('newContactRequired'));
      return;
    }
    let saved: { code?: string } = {};
    const ok = await run(
      '/staff/appointments',
      'POST',
      {
        serviceId,
        startsAt: chosen,
        name: text('name'),
        phone: text('phone'),
        email: text('email'),
        note: text('note'),
      },
      (data) => (saved = (data ?? {}) as { code?: string }),
    );
    if (ok) {
      const when = `${longDay(day)}, ${time(chosen)}`;
      setNotice(
        `${t('newSaved', { code: saved.code ?? '', when })}${text('email') ? ` ${t('newSavedEmail')}` : ''}`,
      );
      setOpen(false);
      setSlots(null);
      setChosen(null);
      router.push(`/programari?zi=${day}`);
    }
  }

  return (
    <section className="stack" aria-labelledby="programare-noua">
      <h2 id="programare-noua" className="ui-visually-hidden">
        {t('newTitle')}
      </h2>
      {notice && <Alert tone="info">{notice}</Alert>}
      {!open ? (
        <div>
          <Button
            onClick={() => {
              setOpen(true);
              void load(serviceId, day);
            }}
          >
            {t('newOpen')}
          </Button>
        </div>
      ) : (
        <Card className="stack">
          <h3>{t('newTitle')}</h3>
          <p className="muted small">{t('newIntro')}</p>
          {error && <Alert tone="error">{error}</Alert>}
          <form method="post" className="stack cal-panel" onSubmit={(e) => void submit(e)}>
            <label className="cal-field">
              {t('newService')}
              <select
                name="service"
                value={serviceId}
                onChange={(e) => void load(e.target.value, day)}
              >
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="cal-field">
              {t('newDay')}
              <input
                type="date"
                name="day"
                value={day}
                onChange={(e) => void load(serviceId, e.target.value)}
              />
            </label>
            {failed && (
              <div className="stack">
                <p className="muted small">{t('slotsFailed')}</p>
                <div>
                  <Button variant="secondary" onClick={() => void load(serviceId, day)}>
                    {t('showSlots')}
                  </Button>
                </div>
              </div>
            )}
            {slots && slots.length === 0 && <p className="muted small">{t('noSlots')}</p>}
            {slots && slots.length > 0 && (
              <ul className="cal-slots" aria-label={t('slotsLabel')}>
                {slots.map((s) => (
                  <li key={s}>
                    <button
                      type="button"
                      className="chip"
                      aria-pressed={chosen === s}
                      onClick={() => setChosen(s)}
                    >
                      {time(s)}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <label className="cal-field">
              {t('newName')}
              <input name="name" required minLength={2} maxLength={120} autoComplete="off" />
            </label>
            <p className="muted small">{t('newContactHint')}</p>
            <label className="cal-field">
              {t('newPhone')}
              <input name="phone" type="tel" maxLength={30} autoComplete="off" />
            </label>
            <label className="cal-field">
              {t('newEmail')}
              <input name="email" type="email" maxLength={254} autoComplete="off" />
            </label>
            <label className="cal-field">
              {t('newNote')}
              <textarea
                name="note"
                maxLength={500}
                rows={2}
                aria-describedby="programare-noua-nota"
              />
              <span id="programare-noua-nota" className="muted small">
                {t('newNoteHint')}
              </span>
            </label>
            <div className="cal-actions__row">
              <Button type="submit" disabled={busy}>
                {t('newSubmit')}
              </Button>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                {t('close')}
              </Button>
            </div>
          </form>
        </Card>
      )}
    </section>
  );
}
