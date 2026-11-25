'use client';

import { STAFF_REPORT_CHANNELS } from '@sesizo/shared';
import { Alert, Button, TextField } from '@sesizo/ui';
import type { LatLng } from '@sesizo/ui/map';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import type { IntakeCategory } from '../../../lib/api.server';

// Harta (Leaflet) se încarcă doar în browser.
const MapView = dynamic(() => import('@sesizo/ui/map'), {
  ssr: false,
  loading: () => <div className="ui-map city-picker" aria-hidden="true" />,
});

type ErrorKey = 'invalid_phone' | 'invalid_photo' | 'invalid_category' | 'location' | 'unknown';

/**
 * Formularul funcționarului: pe ce cale a venit, locul (pinul în centrul hărții), tipul, ce s-a
 * spus și, opțional, datele de contact și o poză (sau scanarea hârtiei).
 */
export function StaffReportForm({
  categories,
  mapCenter,
}: {
  categories: IntakeCategory[];
  mapCenter: { lat: number; lng: number; zoom: number };
}) {
  const t = useTranslations('intake');
  const router = useRouter();
  const [place, setPlace] = useState<LatLng>({ lat: mapCenter.lat, lng: mapCenter.lng });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorKey | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const body = new FormData();
    for (const k of ['channel', 'categoryId', 'description', 'address', 'name', 'phone', 'email']) {
      const v = String(form.get(k) ?? '').trim();
      if (v) body.set(k, v);
    }
    body.set('lat', String(place.lat));
    body.set('lng', String(place.lng));
    const photo = form.get('photo');
    if (photo instanceof File && photo.size > 0) body.set('photo', photo);

    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/reports', {
        method: 'POST',
        body,
        credentials: 'same-origin',
      });
      if (res.ok) {
        const created = (await res.json()) as { id: string };
        router.push(`/dovada/${created.id}?nou=1`);
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        code?: string;
        details?: Array<{ path?: string[] }>;
      };
      const known: ErrorKey[] = ['invalid_phone', 'invalid_photo', 'invalid_category'];
      setError(
        known.includes(data.code as ErrorKey)
          ? (data.code as ErrorKey)
          : res.status === 400
            ? 'location'
            : 'unknown',
      );
    } catch {
      setError('unknown');
    }
    setBusy(false);
    requestAnimationFrame(() => errorRef.current?.focus());
  }

  return (
    <form method="post" className="stack intake__form" onSubmit={onSubmit} noValidate>
      {error && (
        <div ref={errorRef} tabIndex={-1}>
          <Alert tone="error">{t(`errors.${error}`)}</Alert>
        </div>
      )}

      <fieldset className="intake__channels">
        <legend className="ui-field__label">{t('channel')}</legend>
        {STAFF_REPORT_CHANNELS.map((c, i) => (
          <label key={c} className="intake__channel">
            <input type="radio" name="channel" value={c} defaultChecked={i === 0} />
            {t(`channel_${c}`)}
          </label>
        ))}
      </fieldset>

      <div className="ui-field">
        <label className="ui-field__label" htmlFor="intake-category">
          {t('category')}
        </label>
        <select id="intake-category" name="categoryId" className="ui-field__input" required>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.examples ? `${c.name} – ${c.examples}` : c.name}
            </option>
          ))}
        </select>
      </div>

      <div className="ui-field">
        <label className="ui-field__label" htmlFor="intake-description">
          {t('description')}
        </label>
        <p className="ui-field__hint" id="intake-description-hint">
          {t('descriptionHint')}
        </p>
        <textarea
          id="intake-description"
          name="description"
          className="ui-field__input"
          rows={4}
          maxLength={2000}
          aria-describedby="intake-description-hint"
        />
      </div>

      <div className="ui-field">
        <p className="ui-field__label">{t('place')}</p>
        <p className="ui-field__hint">{t('placeHint')}</p>
        <MapView
          className="city-picker"
          center={place}
          zoom={Math.max(mapCenter.zoom, 14)}
          label={t('mapLabel')}
          onCenterChange={setPlace}
          tileUrl={process.env.NEXT_PUBLIC_MAP_TILE_URL || undefined}
        />
      </div>
      <TextField label={t('address')} hint={t('addressHint')} name="address" maxLength={200} />

      <fieldset className="intake__contact stack">
        <legend className="ui-field__label">{t('contact')}</legend>
        <p className="ui-field__hint">{t('contactHint')}</p>
        <TextField label={t('name')} name="name" autoComplete="off" maxLength={100} />
        <TextField
          label={t('phone')}
          hint={t('phoneHint')}
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          maxLength={30}
          error={error === 'invalid_phone' ? t('errors.invalid_phone') : undefined}
        />
        <TextField
          label={t('email')}
          hint={t('emailHint')}
          name="email"
          type="email"
          autoComplete="off"
          maxLength={254}
        />
      </fieldset>

      <div className="ui-field">
        <label className="ui-field__label" htmlFor="intake-photo">
          {t('photo')}
        </label>
        <p className="ui-field__hint" id="intake-photo-hint">
          {t('photoHint')}
        </p>
        <input
          id="intake-photo"
          name="photo"
          type="file"
          accept="image/*"
          aria-describedby="intake-photo-hint"
        />
      </div>

      <Button type="submit" size="large" disabled={busy}>
        {busy ? t('saving') : t('submit')}
      </Button>
    </form>
  );
}
