'use client';

import { Alert, Button } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import type { StaffAppointment } from '../../../lib/api.server';
import { useAdminAction } from '../../../lib/admin-client';
import { apiFetch } from '../../../lib/reauth';
import { localDay, time } from './format';

type Panel = 'cancel' | 'reject' | 'move' | null;

/** Acțiunile pe o programare, după starea ei. Anularea, respingerea și mutarea cer un mesaj. */
export function AppointmentActions({ appointment: a }: { appointment: StaffAppointment }) {
  const t = useTranslations('appointments');
  const { run, busy, error } = useAdminAction();
  const [panel, setPanel] = useState<Panel>(null);
  const base = `/staff/appointments/${a.id}`;
  const started = new Date(a.startsAt) <= new Date();
  const active = ['pending_confirm', 'awaiting_approval', 'confirmed'].includes(a.status);

  if (!active) return null;

  async function withMessage(e: FormEvent<HTMLFormElement>, action: 'cancel' | 'reject') {
    e.preventDefault();
    const message = String(new FormData(e.currentTarget).get('message') ?? '').trim();
    if (await run(`${base}/${action}`, 'POST', { message })) setPanel(null);
  }

  return (
    <div className="stack cal-actions">
      {error && <Alert tone="error">{error}</Alert>}
      <div className="cal-actions__row">
        {a.status === 'awaiting_approval' && (
          <>
            <Button disabled={busy} onClick={() => void run(`${base}/approve`, 'POST')}>
              {t('approve')}
            </Button>
            <Button variant="secondary" onClick={() => setPanel('reject')}>
              {t('reject')}
            </Button>
          </>
        )}
        {a.status === 'confirmed' && !a.checkedInAt && (
          <Button disabled={busy} onClick={() => void run(`${base}/check-in`, 'POST')}>
            {t('checkIn')}
          </Button>
        )}
        {a.status === 'confirmed' && (
          <Button
            variant={a.checkedInAt ? 'primary' : 'secondary'}
            disabled={busy}
            onClick={() => void run(`${base}/complete`, 'POST')}
          >
            {t('complete')}
          </Button>
        )}
        {a.status === 'confirmed' && !a.checkedInAt && started && (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => void run(`${base}/no-show`, 'POST')}
          >
            {t('noShow')}
          </Button>
        )}
        {a.status !== 'pending_confirm' && !a.checkedInAt && (
          <Button variant="secondary" onClick={() => setPanel(panel === 'move' ? null : 'move')}>
            {t('move')}
          </Button>
        )}
        {!a.checkedInAt && (
          <Button
            variant="secondary"
            onClick={() => setPanel(panel === 'cancel' ? null : 'cancel')}
          >
            {t('cancel')}
          </Button>
        )}
      </div>

      {(panel === 'cancel' || panel === 'reject') && (
        <form
          method="post"
          className="stack cal-panel"
          onSubmit={(e) => void withMessage(e, panel)}
        >
          <label className="cal-field">
            {panel === 'cancel' ? t('cancelMessage') : t('rejectMessage')}
            <textarea name="message" required minLength={3} maxLength={500} rows={3} />
            <span className="muted small">{t('messageHint')}</span>
          </label>
          <div className="cal-actions__row">
            <Button type="submit" variant="danger" disabled={busy}>
              {panel === 'cancel' ? t('cancelConfirm') : t('rejectConfirm')}
            </Button>
            <Button variant="secondary" onClick={() => setPanel(null)}>
              {t('close')}
            </Button>
          </div>
        </form>
      )}
      {panel === 'move' && <MovePanel appointment={a} onDone={() => setPanel(null)} />}
    </div>
  );
}

/** Mutarea: alegi ziua, apoi una dintre orele libere; mesajul pentru cetățean e opțional. */
function MovePanel({
  appointment: a,
  onDone,
}: {
  appointment: StaffAppointment;
  onDone: () => void;
}) {
  const t = useTranslations('appointments');
  const { run, busy, error } = useAdminAction();
  const [day, setDay] = useState(localDay(a.startsAt));
  const [slots, setSlots] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);

  async function load(d: string) {
    setDay(d);
    setSlots(null);
    setChosen(null);
    setFailed(false);
    try {
      const res = await apiFetch(
        `/api/staff/appointments/services/${a.serviceId}/slots?from=${d}&days=1`,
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
    if (!chosen) return;
    const message = String(new FormData(e.currentTarget).get('message') ?? '').trim();
    if (
      await run(`/staff/appointments/${a.id}/reschedule`, 'POST', { startsAt: chosen, message })
    ) {
      onDone();
    }
  }

  return (
    <form method="post" className="stack cal-panel" onSubmit={(e) => void submit(e)}>
      {error && <Alert tone="error">{error}</Alert>}
      <label className="cal-field">
        {t('moveDay')}
        <input type="date" value={day} onChange={(e) => void load(e.target.value)} />
      </label>
      {slots === null && !failed && (
        <Button variant="secondary" onClick={() => void load(day)}>
          {t('showSlots')}
        </Button>
      )}
      {failed && <p className="muted small">{t('slotsFailed')}</p>}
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
        {t('moveMessage')}
        <textarea name="message" maxLength={500} rows={2} />
      </label>
      <div className="cal-actions__row">
        <Button type="submit" disabled={busy || !chosen}>
          {t('moveConfirm')}
        </Button>
        <Button variant="secondary" onClick={onDone}>
          {t('close')}
        </Button>
      </div>
    </form>
  );
}
