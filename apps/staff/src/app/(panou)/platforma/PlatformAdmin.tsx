'use client';

import { FEATURES, type Features } from '@sesizo/shared';
import { Alert, Button, Card, TextField } from '@sesizo/ui';
import type { LatLng } from '@sesizo/ui/map';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useId, useState, type FormEvent } from 'react';
import { useAdminAction } from '../../../lib/admin-client';
import { ConfirmButton } from '../setari/ConfirmButton';

// Harta (Leaflet) se încarcă doar în browser.
const MapView = dynamic(() => import('@sesizo/ui/map'), {
  ssr: false,
  loading: () => <div className="ui-map platform-map" aria-hidden="true" />,
});

const ROMANIA = { lat: 45.9432, lng: 24.9668 };
const CITY_ZOOM = 13;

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

/** „Instituție nouă”: nume, adresă, centrul hărții (ales pe hartă) și primul admin. */
export function NewInstitution({ publicUrl }: { publicUrl: string | null }) {
  const t = useTranslations('platform');
  const ts = useTranslations('settings');
  const id = useId();
  const { run, busy, error } = useAdminAction();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [center, setCenter] = useState<LatLng>(ROMANIA);
  const [moved, setMoved] = useState(false);
  const [mapError, setMapError] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!moved) {
      setMapError(true);
      return;
    }
    const f = new FormData(e.currentTarget);
    const ok = await run('/platform/institutions', 'POST', {
      name,
      slug,
      map: { lat: center.lat, lng: center.lng, zoom: CITY_ZOOM },
      admin: { name: f.get('adminName'), email: f.get('adminEmail') },
    });
    if (ok) {
      setDone(name);
      setOpen(false);
      setName('');
      setSlug('');
      setSlugEdited(false);
      setCenter(ROMANIA);
      setMoved(false);
    }
  }

  if (!open) {
    return (
      <div className="stack">
        {done && <Alert>{t('created', { name: done })}</Alert>}
        <Button
          onClick={() => {
            setOpen(true);
            setDone(null);
          }}
        >
          {t('add')}
        </Button>
      </div>
    );
  }

  return (
    <Card className="stack">
      <h2 className="admin-form__title">{t('addTitle')}</h2>
      {error && <Alert tone="error">{error}</Alert>}
      <form method="post" className="admin-form" onSubmit={submit} noValidate>
        <TextField
          label={t('name')}
          hint={t('nameHint')}
          name="name"
          required
          minLength={3}
          maxLength={120}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (!slugEdited) setSlug(slugify(e.target.value));
          }}
        />
        <TextField
          label={t('slug')}
          hint={t('slugHint', { url: `${publicUrl ?? ''}/${slug || 'primaria-exemplu'}` })}
          name="slug"
          required
          maxLength={60}
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          value={slug}
          onChange={(e) => {
            setSlug(e.target.value.toLowerCase());
            setSlugEdited(true);
          }}
        />
        <div className="ui-field">
          <p id={`${id}-map`} className="ui-field__label">
            {t('mapCenter')}
          </p>
          <p className="ui-field__hint">{t('mapHint')}</p>
          <div className={mapError ? 'map-wrap map-wrap--error' : 'map-wrap'}>
            <MapView
              className="platform-map"
              center={center}
              zoom={moved ? CITY_ZOOM : 7}
              label={t('mapLabel')}
              onCenterChange={(c) => {
                setCenter(c);
                setMoved(true);
                setMapError(false);
              }}
              tileUrl={process.env.NEXT_PUBLIC_MAP_TILE_URL || undefined}
            />
          </div>
          <p role="status" className={mapError ? 'due--overdue' : 'muted'}>
            {mapError
              ? t('mapRequired')
              : moved
                ? t('mapChosen', { lat: center.lat.toFixed(4), lng: center.lng.toFixed(4) })
                : ''}
          </p>
        </div>
        <fieldset className="admin-fieldset">
          <legend>{t('firstAdmin')}</legend>
          <p className="muted">{t('firstAdminHint')}</p>
          <TextField
            label={t('adminName')}
            name="adminName"
            required
            minLength={2}
            maxLength={120}
          />
          <TextField
            label={t('adminEmail')}
            name="adminEmail"
            type="email"
            required
            autoComplete="off"
          />
        </fieldset>
        <div className="admin-form__actions">
          <Button type="submit" disabled={busy}>
            {busy ? ts('saving') : t('create')}
          </Button>
          <Button variant="secondary" onClick={() => setOpen(false)}>
            {ts('cancel')}
          </Button>
        </div>
      </form>
    </Card>
  );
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
export function StartSupport({ institutionId, name }: { institutionId: string; name: string }) {
  const t = useTranslations('platform');
  const ts = useTranslations('settings');
  const id = useId();
  const [open, setOpen] = useState(false);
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
      const res = await fetch(`/api/platform/institutions/${institutionId}/support`, {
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
}: {
  institutionId: string;
  name: string;
  features: Features;
}) {
  const t = useTranslations('platform');
  const ts = useTranslations('settings');
  const id = useId();
  const { run, busy, error } = useAdminAction();
  const [open, setOpen] = useState(false);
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
