'use client';

import { Alert, Button, Card, TextField } from '@sesizo/ui';
import type { LatLng } from '@sesizo/ui/map';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { prepareAntispam, takeAntispam } from '../../../lib/antispam';
import type { CityKind } from '../../../lib/api.server';

// Harta (Leaflet) se încarcă doar în browser.
const MapView = dynamic(() => import('@sesizo/ui/map'), {
  ssr: false,
  loading: () => <div className="ui-map subscribe-map" aria-hidden="true" />,
});

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const KINDS: CityKind[] = ['outage', 'announcement', 'works', 'event', 'investment', 'place'];
const DEFAULT_KINDS: CityKind[] = ['outage', 'announcement', 'works'];
const RADII = [300, 500, 1000, 3000, 10000];

/**
 * „Anunță-mă pentru zona mea”: locul (pe hartă), raza, ce interesează și emailul. Confirmarea vine
 * pe email; răspunsul e mereu același (nu dezvăluie dacă adresa era deja abonată).
 */
export function SubscribeArea({
  slug,
  center,
}: {
  slug: string;
  center: { lat: number; lng: number; zoom: number };
}) {
  const t = useTranslations('cityMap');
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<LatLng>({ lat: center.lat, lng: center.lng });
  const [kinds, setKinds] = useState<Set<CityKind>>(new Set(DEFAULT_KINDS));
  const [errors, setErrors] = useState<{ email?: string; kinds?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) prepareAntispam();
  }, [open]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get('email') ?? '').trim();
    const next = {
      ...(EMAIL.test(email) ? {} : { email: t('errorEmail') }),
      ...(kinds.size ? {} : { kinds: t('errorKinds') }),
    };
    setErrors(next);
    setError(null);
    if (Object.keys(next).length) return;
    setSending(true);
    try {
      const res = await fetch(`/api/public/institutions/${slug}/city-map/subscriptions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          lat: Number(place.lat.toFixed(6)),
          lng: Number(place.lng.toFixed(6)),
          radiusMeters: Number(f.get('radius')),
          kinds: [...kinds],
          website: String(f.get('website') ?? ''),
          altcha: await takeAntispam(),
        }),
      });
      if (res.status === 202) setDone(email);
      else setError(res.status === 429 ? t('errorRate') : t('errorSend'));
    } catch {
      setError(t('errorSend'));
    } finally {
      setSending(false);
      requestAnimationFrame(() => resultRef.current?.focus());
    }
  }

  if (done) {
    return (
      <div ref={resultRef} tabIndex={-1}>
        <Alert tone="info">{t('subscribeSent', { email: done })}</Alert>
      </div>
    );
  }
  if (!open) {
    return (
      <div>
        <Button
          variant="secondary"
          onClick={() => {
            setOpen(true);
            requestAnimationFrame(() => titleRef.current?.focus());
          }}
        >
          {t('subscribeOpen')}
        </Button>
      </div>
    );
  }
  return (
    <Card className="stack">
      <h2 ref={titleRef} tabIndex={-1}>
        {t('subscribeTitle')}
      </h2>
      <p className="muted">{t('subscribeIntro')}</p>
      {error && (
        <div ref={resultRef} tabIndex={-1}>
          <Alert tone="error">{error}</Alert>
        </div>
      )}
      <form method="post" className="stack" onSubmit={(e) => void submit(e)} noValidate>
        <div className="ui-field">
          <p className="ui-field__label">{t('subscribePlace')}</p>
          <p className="ui-field__hint">{t('subscribePlaceHint')}</p>
          <MapView
            className="subscribe-map"
            center={place}
            zoom={Math.max(center.zoom, 14)}
            label={t('subscribeMapLabel')}
            onCenterChange={setPlace}
            tileUrl={process.env.NEXT_PUBLIC_MAP_TILE_URL || undefined}
          />
        </div>
        <div className="ui-field">
          <label className="ui-field__label" htmlFor="abonare-raza">
            {t('subscribeRadius')}
          </label>
          <select id="abonare-raza" name="radius" className="ui-field__input" defaultValue="500">
            {RADII.map((m) => (
              <option key={m} value={m}>
                {m >= 10000
                  ? t('radiusCity')
                  : m >= 1000
                    ? t('radiusKm', { km: m / 1000 })
                    : t('radiusM', { m })}
              </option>
            ))}
          </select>
        </div>
        <fieldset
          className="map-layers"
          aria-describedby={errors.kinds ? 'abonare-tipuri' : undefined}
        >
          <legend className="ui-field__label">{t('subscribeKinds')}</legend>
          {KINDS.map((k) => (
            <label key={k} className="map-layers__item">
              <input
                type="checkbox"
                checked={kinds.has(k)}
                onChange={() =>
                  setKinds((cur) => {
                    const next = new Set(cur);
                    if (next.has(k)) next.delete(k);
                    else next.add(k);
                    return next;
                  })
                }
              />
              {t(`kind_${k}`)}
            </label>
          ))}
        </fieldset>
        {errors.kinds && (
          <p id="abonare-tipuri" className="ui-field__error">
            {errors.kinds}
          </p>
        )}
        <TextField
          label={t('subscribeEmail')}
          hint={t('subscribeEmailHint')}
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          maxLength={254}
          error={errors.email}
        />
        {/* Câmp-capcană: ascuns pentru oameni, completat de roboți. */}
        <div className="hp-field" aria-hidden="true">
          <label htmlFor="abonare-website">Website</label>
          <input id="abonare-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
        </div>
        <Button type="submit" disabled={sending}>
          {sending ? t('sending') : t('subscribeSubmit')}
        </Button>
      </form>
    </Card>
  );
}
