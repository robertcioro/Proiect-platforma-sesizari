'use client';

import { Alert, Button, Card, TextField } from '@sesizo/ui';
import type { LatLng } from '@sesizo/ui/map';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useState, type FormEvent } from 'react';
import type { CityKind, MapItem, OutageUtility } from '../../../../lib/api.server';
import { useAdminAction } from '../../../../lib/admin-client';

// Harta (Leaflet) se încarcă doar în browser.
const MapView = dynamic(() => import('@sesizo/ui/map'), {
  ssr: false,
  loading: () => <div className="ui-map city-picker" aria-hidden="true" />,
});

const KINDS: CityKind[] = ['outage', 'announcement', 'works', 'investment', 'event', 'place'];
const UTILITIES: OutageUtility[] = ['water', 'sewer', 'power', 'gas', 'heating', 'road', 'other'];
const RADII = [50, 100, 200, 300, 500, 1000, 2000];
const TZ = 'Europe/Bucharest';

const when = (iso: string) =>
  new Intl.DateTimeFormat('ro-RO', {
    timeZone: TZ,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));

/** ISO → valoarea unui câmp „datetime-local” (ora locală a browserului). */
function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const fromLocalInput = (v: FormDataEntryValue | null) =>
  v && String(v) ? new Date(String(v)).toISOString() : null;

export function CityItemsAdmin({
  items,
  center,
}: {
  items: MapItem[];
  center: { lat: number; lng: number; zoom: number };
}) {
  const t = useTranslations('cityMap');
  const { run, busy, error } = useAdminAction();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const period = (i: MapItem) =>
    i.endsAt
      ? t('period', { from: when(i.startsAt), to: when(i.endsAt) })
      : t('periodOpen', { from: when(i.startsAt) });

  return (
    <div className="stack">
      {notice && <Alert tone="info">{notice}</Alert>}
      {error && <Alert tone="error">{error}</Alert>}
      {editing === 'new' ? (
        <ItemForm
          center={center}
          onDone={(saved) => {
            setEditing(null);
            if (saved) setNotice(t('saved'));
          }}
        />
      ) : (
        <div>
          <Button
            onClick={() => {
              setNotice(null);
              setEditing('new');
            }}
          >
            {t('add')}
          </Button>
        </div>
      )}
      {items.length === 0 && editing !== 'new' && <p className="muted">{t('empty')}</p>}
      <ul className="admin-list">
        {items.map((i) =>
          editing === i.id ? (
            <li key={i.id} className="admin-item">
              <ItemForm
                item={i}
                center={center}
                onDone={(saved) => {
                  setEditing(null);
                  if (saved) setNotice(t('saved'));
                }}
              />
            </li>
          ) : (
            <li
              key={i.id}
              className={i.status === 'done' ? 'admin-item admin-item--inactive' : 'admin-item'}
            >
              <div className="admin-item__row">
                <span className="city-item">
                  <span className={`map-legend__pin ui-pin ui-pin--${i.kind}`} aria-hidden="true" />
                  <span>
                    <strong>{i.title}</strong>
                    <span className="row__meta">
                      {t(`kind_${i.kind}`)}
                      {i.utility && <> · {t(`utility_${i.utility}`)}</>} · {t(`status_${i.status}`)}{' '}
                      · {period(i)}
                      {i.address && <> · {i.address}</>}
                      {!i.isPublic && <> · {t('hidden')}</>}
                    </span>
                  </span>
                </span>
                <span className="city-item__actions">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setNotice(null);
                      setEditing(i.id);
                    }}
                  >
                    {t('edit')}
                  </Button>
                  {i.status !== 'done' && (
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void run(`/staff/map-items/${i.id}`, 'PATCH', { status: 'done' })
                      }
                    >
                      {t('finish')}
                    </Button>
                  )}
                </span>
              </div>
            </li>
          ),
        )}
      </ul>
    </div>
  );
}

function ItemForm({
  item,
  center,
  onDone,
}: {
  item?: MapItem;
  center: { lat: number; lng: number; zoom: number };
  onDone: (saved: boolean) => void;
}) {
  const t = useTranslations('cityMap');
  const { run, busy, error, setError } = useAdminAction();
  const [kind, setKind] = useState<CityKind>(item?.kind ?? 'outage');
  const [place, setPlace] = useState<LatLng>(
    item?.location ?? { lat: center.lat, lng: center.lng },
  );

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const title = String(f.get('title') ?? '').trim();
    if (title.length < 3 || title.length > 120) return setError(t('errorTitle'));
    const utility = kind === 'outage' ? String(f.get('utility') ?? '') : null;
    if (kind === 'outage' && !utility) return setError(t('errorUtility'));
    const startsAt = fromLocalInput(f.get('startsAt'));
    const endsAt = fromLocalInput(f.get('endsAt'));
    if (startsAt && endsAt && endsAt <= startsAt) return setError(t('errorPeriod'));
    const radius = String(f.get('radius') ?? '');
    const body = {
      ...(item ? {} : { kind }),
      ...(kind === 'outage' ? { utility } : {}),
      title,
      description: String(f.get('description') ?? ''),
      address: String(f.get('address') ?? ''),
      lat: Number(place.lat.toFixed(6)),
      lng: Number(place.lng.toFixed(6)),
      radiusMeters: radius ? Number(radius) : null,
      status: String(f.get('status')),
      ...(startsAt ? { startsAt } : {}),
      endsAt,
      isPublic: f.get('isPublic') === 'on',
    };
    const ok = await run(
      item ? `/staff/map-items/${item.id}` : '/staff/map-items',
      item ? 'PATCH' : 'POST',
      body,
    );
    if (ok) onDone(true);
  }

  return (
    <Card className="stack">
      <h2 className="admin-form__title">
        {item ? t('editTitle', { title: item.title }) : t('addTitle')}
      </h2>
      {error && <Alert tone="error">{error}</Alert>}
      <form method="post" className="admin-form" onSubmit={(e) => void submit(e)}>
        {!item && (
          <fieldset className="ap-fieldset">
            <legend>{t('kindLabel')}</legend>
            <div className="city-kinds">
              {KINDS.map((k) => (
                <label key={k} className="ap-check">
                  <input
                    type="radio"
                    name="kind"
                    checked={kind === k}
                    onChange={() => setKind(k)}
                  />
                  {t(`kind_${k}`)}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {kind === 'outage' && (
          <div className="ui-field">
            <label className="ui-field__label" htmlFor="city-utility">
              {t('utilityLabel')}
            </label>
            <select
              id="city-utility"
              name="utility"
              className="ui-field__input"
              defaultValue={item?.utility ?? ''}
              required
            >
              <option value="" disabled>
                —
              </option>
              {UTILITIES.map((u) => (
                <option key={u} value={u}>
                  {t(`utility_${u}`)}
                </option>
              ))}
            </select>
          </div>
        )}
        <TextField
          label={t('title')}
          hint={t('titleHint')}
          name="title"
          maxLength={120}
          required
          defaultValue={item?.title}
        />
        <div className="ui-field">
          <label className="ui-field__label" htmlFor="city-description">
            {t('description')}
          </label>
          <textarea
            id="city-description"
            name="description"
            className="ui-field__input"
            rows={3}
            maxLength={2000}
            defaultValue={item?.description ?? ''}
            aria-describedby="city-description-hint"
          />
          <p id="city-description-hint" className="ui-field__hint">
            {t('descriptionHint')}
          </p>
        </div>
        <TextField
          label={t('address')}
          hint={t('addressHint')}
          name="address"
          maxLength={200}
          defaultValue={item?.address ?? ''}
        />
        <div className="ui-field">
          <p className="ui-field__label">{t('place')}</p>
          <p className="ui-field__hint">{t('placeHint')}</p>
          <MapView
            className="city-picker"
            center={place}
            zoom={item ? 16 : Math.max(center.zoom, 14)}
            label={t('mapLabel')}
            onCenterChange={setPlace}
            tileUrl={process.env.NEXT_PUBLIC_MAP_TILE_URL || undefined}
          />
        </div>
        <div className="ui-field">
          <label className="ui-field__label" htmlFor="city-radius">
            {t('radius')}
          </label>
          <select
            id="city-radius"
            name="radius"
            className="ui-field__input"
            defaultValue={item?.radiusMeters ?? ''}
          >
            <option value="">{t('radiusNone')}</option>
            {RADII.map((m) => (
              <option key={m} value={m}>
                {t('radiusValue', { meters: m })}
              </option>
            ))}
          </select>
        </div>
        <div className="ui-field">
          <label className="ui-field__label" htmlFor="city-status">
            {t('status')}
          </label>
          <select
            id="city-status"
            name="status"
            className="ui-field__input"
            defaultValue={item?.status ?? 'active'}
          >
            {(['planned', 'active', 'done'] as const).map((s) => (
              <option key={s} value={s}>
                {t(`status_${s}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="ap-interval">
          <TextField
            label={t('startsAt')}
            name="startsAt"
            type="datetime-local"
            defaultValue={toLocalInput(item?.startsAt)}
          />
          <TextField
            label={t('endsAt')}
            hint={t('endsAtHint')}
            name="endsAt"
            type="datetime-local"
            defaultValue={toLocalInput(item?.endsAt)}
          />
        </div>
        <label className="ap-check">
          <input type="checkbox" name="isPublic" defaultChecked={item?.isPublic ?? true} />
          {t('isPublic')}
        </label>
        <div className="admin-form__actions">
          <Button type="submit" disabled={busy}>
            {busy ? t('saving') : t('save')}
          </Button>
          <Button variant="secondary" onClick={() => onDone(false)}>
            {t('cancel')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
