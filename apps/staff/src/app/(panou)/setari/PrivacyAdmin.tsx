'use client';

import { Alert, Button, Card, TextField } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import { useAdminAction } from '../../../lib/admin-client';
import { formatDateTime } from '../../../lib/format';
import { ConfirmButton } from './ConfirmButton';
import { apiFetch } from '../../../lib/reauth';

const MONTHS = [6, 12, 24, 36, 48, 60];

export interface PrivacySettings {
  dpoName: string | null;
  dpoEmail: string | null;
  retentionMonths: number;
}

/** Persoana de contact pentru datele personale și perioada de păstrare a emailurilor. */
export function PrivacySettingsForm({ settings }: { settings: PrivacySettings }) {
  const t = useTranslations('privacyAdmin');
  const ts = useTranslations('settings');
  const id = useId();
  const { run, busy, error } = useAdminAction();
  const [saved, setSaved] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaved(false);
    const f = new FormData(e.currentTarget);
    if (
      await run('/admin/privacy', 'PUT', {
        dpoName: f.get('dpoName'),
        dpoEmail: f.get('dpoEmail'),
        retentionMonths: Number(f.get('retentionMonths')),
      })
    )
      setSaved(true);
  }

  return (
    <Card className="stack">
      <h2 className="admin-form__title">{t('settingsTitle')}</h2>
      <p className="muted">{t('settingsIntro')}</p>
      {error && <Alert tone="error">{error}</Alert>}
      {saved && <Alert>{t('saved')}</Alert>}
      <form method="post" className="admin-form" onSubmit={submit}>
        <TextField
          label={t('dpoName')}
          hint={t('dpoNameHint')}
          name="dpoName"
          defaultValue={settings.dpoName ?? ''}
          maxLength={120}
        />
        <TextField
          label={t('dpoEmail')}
          name="dpoEmail"
          type="email"
          defaultValue={settings.dpoEmail ?? ''}
        />
        <div className="ui-field">
          <label htmlFor={`${id}-months`} className="ui-field__label">
            {t('retention')}
          </label>
          <p id={`${id}-hint`} className="ui-field__hint">
            {t('retentionHint')}
          </p>
          <select
            id={`${id}-months`}
            name="retentionMonths"
            defaultValue={String(settings.retentionMonths)}
            aria-describedby={`${id}-hint`}
            className="ui-field__input"
          >
            {MONTHS.map((m) => (
              <option key={m} value={m}>
                {t('months', { count: m })}
              </option>
            ))}
          </select>
        </div>
        <div className="admin-form__actions">
          <Button type="submit" disabled={busy}>
            {busy ? ts('saving') : ts('save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

interface Found {
  reports: Array<{ code: string; createdAt: string; status: string; category: string }>;
  supported: Array<{ code: string; since: string }>;
  appointments: Array<{ code: string; service: string; startsAt: string; status: string }>;
}

/** Cererea unui cetățean: ce date avem (acces) și ștergerea lor. */
export function CitizenRequest() {
  const t = useTranslations('privacyAdmin');
  const tst = useTranslations('statuses');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  async function call(path: string) {
    const res = await apiFetch(`/api/admin/privacy/${path}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, phone }),
    });
    if (!res.ok) throw new Error(String(res.status));
    return res;
  }

  async function lookup(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    setFound(null);
    try {
      setFound((await (await call('lookup')).json()) as Found);
    } catch {
      setMessage({ tone: 'error', text: t('whoInvalid') });
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    setBusy(true);
    try {
      const blob = await (await call('export')).blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'date-personale.json';
      a.click();
      URL.revokeObjectURL(url);
      setMessage({ tone: 'info', text: t('exported') });
    } catch {
      setMessage({ tone: 'error', text: t('error') });
    } finally {
      setBusy(false);
    }
  }

  async function erase() {
    setBusy(true);
    try {
      const r = (await (await call('erase')).json()) as {
        reports: number;
        supported: number;
        appointments: number;
        photos: number;
      };
      setFound(null);
      setMessage({ tone: 'info', text: t('erased', r) });
    } catch {
      setMessage({ tone: 'error', text: t('error') });
    } finally {
      setBusy(false);
    }
  }

  const nothing =
    found &&
    found.reports.length === 0 &&
    found.supported.length === 0 &&
    found.appointments.length === 0;
  return (
    <Card className="stack">
      <h2 className="admin-form__title">{t('requestTitle')}</h2>
      <p className="muted">{t('requestIntro')}</p>
      <form method="post" className="admin-form admin-form--row" onSubmit={lookup}>
        <TextField
          label={t('citizenEmail')}
          name="email"
          type="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setFound(null);
          }}
        />
        {/* Telefonul: pentru sesizările primite la telefon sau la ghișeu (fără email). */}
        <TextField
          label={t('citizenPhone')}
          name="phone"
          type="tel"
          inputMode="tel"
          value={phone}
          onChange={(e) => {
            setPhone(e.target.value);
            setFound(null);
          }}
        />
        <Button type="submit" disabled={busy || (!email && !phone)}>
          {t('search')}
        </Button>
      </form>
      <div role="status">
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
        {nothing && <p>{t('nothing')}</p>}
      </div>
      {found && !nothing && (
        <div className="stack">
          <p>
            {t('found', {
              reports: found.reports.length,
              supported: found.supported.length,
              appointments: found.appointments.length,
            })}
          </p>
          <ul className="privacy-found">
            {found.reports.map((r) => (
              <li key={r.code}>
                {r.code} · {r.category} · {tst(r.status)} · {formatDateTime(r.createdAt)}
              </li>
            ))}
            {found.supported.map((s) => (
              <li key={`s-${s.code}`}>{t('supportedItem', { code: s.code })}</li>
            ))}
            {found.appointments.map((a) => (
              <li key={`a-${a.code}`}>
                {t('appointmentItem', {
                  code: a.code,
                  service: a.service,
                  when: formatDateTime(a.startsAt),
                })}
              </li>
            ))}
          </ul>
          <div className="admin-form__actions">
            <Button variant="secondary" disabled={busy} onClick={() => void download()}>
              {t('download')}
            </Button>
            <ConfirmButton variant="danger" disabled={busy} onConfirm={() => void erase()}>
              {t('erase')}
            </ConfirmButton>
          </div>
          <p className="muted">{t('eraseHint')}</p>
        </div>
      )}
    </Card>
  );
}
