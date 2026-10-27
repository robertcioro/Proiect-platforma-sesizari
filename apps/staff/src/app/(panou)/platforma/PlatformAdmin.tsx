'use client';

import { FEATURES, type Features } from '@sesizo/shared';
import { Alert, Button, TextField } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import { useAdminAction } from '../../../lib/admin-client';
import { ConfirmButton } from '../setari/ConfirmButton';
import { apiFetch } from '../../../lib/reauth';

/** Adresa scurtă din nume: fără diacritice, litere mici, cratime. */
export function slugify(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** „Invită un admin” pentru o instituție existentă. */
export function InviteAdmin({ institutionId, name }: { institutionId: string; name: string }) {
  const t = useTranslations('platform');
  const ts = useTranslations('settings');
  const { run, busy, error } = useAdminAction();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (
      await run(`/platform/institutions/${institutionId}/admins`, 'POST', {
        name: f.get('name'),
        email: f.get('email'),
      })
    ) {
      setDone(true);
      setOpen(false);
    }
  }

  if (!open) {
    return (
      <div className="admin-actions__buttons">
        {done && <span className="contrast-ok">{t('invited')}</span>}
        <Button
          variant="secondary"
          onClick={() => {
            setOpen(true);
            setDone(false);
          }}
          aria-label={t('inviteAdminFor', { name })}
        >
          {t('inviteAdmin')}
        </Button>
      </div>
    );
  }
  return (
    <form method="post" className="admin-form admin-form--inline" onSubmit={submit}>
      {error && <Alert tone="error">{error}</Alert>}
      <TextField label={t('adminName')} name="name" required minLength={2} maxLength={120} />
      <TextField label={t('adminEmail')} name="email" type="email" required autoComplete="off" />
      <div className="admin-form__actions">
        <Button type="submit" disabled={busy}>
          {busy ? ts('saving') : t('sendInvite')}
        </Button>
        <Button variant="secondary" onClick={() => setOpen(false)}>
          {ts('cancel')}
        </Button>
      </div>
    </form>
  );
}

/** Suspendă (cu confirmare) sau reactivează o instituție. */
export function SuspendToggle({
  institutionId,
  name,
  suspended,
}: {
  institutionId: string;
  name: string;
  suspended: boolean;
}) {
  const t = useTranslations('platform');
  const { run, busy, error } = useAdminAction();
  const path = `/platform/institutions/${institutionId}/${suspended ? 'reactivate' : 'suspend'}`;
  return (
    <>
      {error && <Alert tone="error">{error}</Alert>}
      {suspended ? (
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => void run(path, 'POST')}
          aria-label={t('reactivateFor', { name })}
        >
          {t('reactivate')}
        </Button>
      ) : (
        <ConfirmButton variant="danger" disabled={busy} onConfirm={() => void run(path, 'POST')}>
          {t('suspend')}
        </ConfirmButton>
      )}
    </>
  );
}

/** „Intră ca suport”: motiv obligatoriu; apoi panoul instituției, ca administrator, max. 60 min. */
export function StartSupport({
  institutionId,
  name,
  defaultOpen = false,
}: {
  institutionId: string;
  name: string;
  /** Deschis direct (ex. din căutarea rapidă). */
  defaultOpen?: boolean;
}) {
  const t = useTranslations('platform');
  const ts = useTranslations('settings');
  const id = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim();
    if (reason.length < 10) {
      setError(t('supportReasonShort'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/platform/institutions/${institutionId}/support`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      });
      if (res.ok) {
        // Încărcare completă: de acum, panoul e al instituției (altă sesiune).
        window.location.assign('/');
        return;
      }
      setError(res.status === 409 ? t('supportSuspended') : ts('errors.unknown'));
    } catch {
      setError(ts('errors.unknown'));
    }
    setBusy(false);
  }

  if (!open) {
    return (
      <Button
        variant="secondary"
        onClick={() => setOpen(true)}
        aria-label={t('supportFor', { name })}
      >
        {t('support')}
      </Button>
    );
  }
  return (
    <form method="post" className="admin-form admin-form--inline" onSubmit={submit} noValidate>
      {error && <Alert tone="error">{error}</Alert>}
      <div className="ui-field">
        <label htmlFor={`${id}-reason`} className="ui-field__label">
          {t('supportReason')}
        </label>
        <p id={`${id}-hint`} className="ui-field__hint">
          {t('supportReasonHint')}
        </p>
        <textarea
          id={`${id}-reason`}
          name="reason"
          rows={3}
          minLength={10}
          maxLength={500}
          required
          aria-describedby={`${id}-hint`}
          className="ui-field__input action-form__textarea"
        />
      </div>
      <div className="admin-form__actions">
        <Button type="submit" disabled={busy}>
          {busy ? ts('saving') : t('supportStart')}
        </Button>
        <Button variant="secondary" onClick={() => setOpen(false)}>
          {ts('cancel')}
        </Button>
      </div>
    </form>
  );
}

/**
 * „Funcții”: ce are pornit instituția (echipa din teren, harta publică etc.). Ce e oprit dispare
 * din panoul și din portalul ei, iar serverul refuză folosirea.
 */
export function FeaturesEditor({
  institutionId,
  name,
  features,
  defaultOpen = false,
}: {
  institutionId: string;
  name: string;
  features: Features;
  /** Deschis direct (ex. din căutarea rapidă). */
  defaultOpen?: boolean;
}) {
  const t = useTranslations('platform');
  const ts = useTranslations('settings');
  const id = useId();
  const { run, busy, error } = useAdminAction();
  const [open, setOpen] = useState(defaultOpen);
  const [saved, setSaved] = useState(false);
  const off = FEATURES.filter((k) => !features[k]).length;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaved(false);
    const f = new FormData(e.currentTarget);
    const next = Object.fromEntries(FEATURES.map((k) => [k, f.get(k) === 'on']));
    if (await run(`/platform/institutions/${institutionId}/features`, 'PUT', { features: next })) {
      setSaved(true);
      setOpen(false);
    }
  }

  if (!open) {
    return (
      <>
        {saved && <Alert>{t('featuresSaved')}</Alert>}
        <Button
          variant="secondary"
          onClick={() => setOpen(true)}
          aria-label={t('featuresFor', { name })}
        >
          {off > 0 ? t('featuresOff', { count: off }) : t('features')}
        </Button>
      </>
    );
  }
  return (
    <form method="post" className="admin-form admin-form--inline" onSubmit={submit}>
      {error && <Alert tone="error">{error}</Alert>}
      <fieldset className="features-list">
        <legend className="ui-field__label">{t('featuresLegend', { name })}</legend>
        {FEATURES.map((k) => (
          <div key={k} className="features-list__item">
            <input
              type="checkbox"
              id={`${id}-${k}`}
              name={k}
              defaultChecked={features[k]}
              aria-describedby={`${id}-${k}-hint`}
            />
            <label htmlFor={`${id}-${k}`}>
              <strong>{t(`feature.${k}`)}</strong>
              <span id={`${id}-${k}-hint`} className="muted features-list__hint">
                {t(`featureHint.${k}`)}
              </span>
            </label>
          </div>
        ))}
      </fieldset>
      <div className="admin-form__actions">
        <Button type="submit" disabled={busy}>
          {busy ? ts('saving') : ts('save')}
        </Button>
        <Button variant="secondary" onClick={() => setOpen(false)}>
          {ts('cancel')}
        </Button>
      </div>
    </form>
  );
}
