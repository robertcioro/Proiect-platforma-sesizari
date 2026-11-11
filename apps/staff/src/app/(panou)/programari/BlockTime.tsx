'use client';

import { Alert, Button, Card } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { useAdminAction } from '../../../lib/admin-client';

const toMinute = (v: FormDataEntryValue | null) => {
  const m = /^(\d{2}):(\d{2})$/.exec(String(v ?? ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Blochează un interval (ședință, pauză) sau ziua întreagă pe un ghișeu. */
export function BlockTime({
  desks,
  day,
}: {
  desks: Array<{ id: string; name: string }>;
  day: string;
}) {
  const t = useTranslations('appointments');
  const { run, busy, error, setError } = useAdminAction();
  const [open, setOpen] = useState(false);
  const [wholeDay, setWholeDay] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setNotice(null);
    const f = new FormData(e.currentTarget);
    const startMinute = wholeDay ? 0 : toMinute(f.get('start'));
    const endMinute = wholeDay ? 1440 : toMinute(f.get('end'));
    if (startMinute === null || endMinute === null || startMinute >= endMinute) {
      setError(t('blockInvalid'));
      return;
    }
    const ok = await run('/staff/appointments/blocks', 'POST', {
      deskId: String(f.get('desk')),
      day: String(f.get('day')),
      startMinute,
      endMinute,
      reason: String(f.get('reason') ?? ''),
    });
    if (ok) {
      setOpen(false);
      setNotice(t('blockSaved'));
    }
  }

  return (
    <section className="stack" aria-labelledby="blocare">
      <h2 id="blocare">{t('blockTitle')}</h2>
      {notice && <Alert tone="info">{notice}</Alert>}
      {!open ? (
        <div>
          <Button variant="secondary" onClick={() => setOpen(true)}>
            {t('blockOpen')}
          </Button>
        </div>
      ) : (
        <Card>
          <form method="post" className="stack" onSubmit={(e) => void submit(e)}>
            <p className="muted small">{t('blockHint')}</p>
            {error && <Alert tone="error">{error}</Alert>}
            <label className="cal-field">
              {t('desk')}
              <select name="desk" required>
                {desks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="cal-field">
              {t('blockDay')}
              <input type="date" name="day" defaultValue={day} required />
            </label>
            <label className="ap-check">
              <input
                type="checkbox"
                checked={wholeDay}
                onChange={(e) => setWholeDay(e.target.checked)}
              />
              {t('wholeDay')}
            </label>
            {!wholeDay && (
              <div className="cal-actions__row">
                <label className="cal-field">
                  {t('from')}
                  <input type="time" name="start" step={300} required />
                </label>
                <label className="cal-field">
                  {t('to')}
                  <input type="time" name="end" step={300} required />
                </label>
              </div>
            )}
            <label className="cal-field">
              {t('reason')}
              <input type="text" name="reason" maxLength={160} />
            </label>
            <div className="cal-actions__row">
              <Button type="submit" disabled={busy}>
                {t('blockSubmit')}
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

export function UnblockButton({ id }: { id: string }) {
  const t = useTranslations('appointments');
  const { run, busy } = useAdminAction();
  return (
    <Button
      variant="secondary"
      disabled={busy}
      onClick={() => void run(`/staff/appointments/blocks/${id}`, 'DELETE')}
    >
      {t('unblock')}
    </Button>
  );
}
