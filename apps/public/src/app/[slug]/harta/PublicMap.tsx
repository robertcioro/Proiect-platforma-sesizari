'use client';

import type { MapPoint } from '@sesizo/ui/points';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useMemo, useState } from 'react';
import type { CityItem, CityKind } from '../../../lib/api.server';

// Harta (Leaflet) se încarcă doar în browser.
const PointsMap = dynamic(() => import('@sesizo/ui/points'), {
  ssr: false,
  loading: () => <div className="ui-map public-map" aria-hidden="true" />,
});

// Textele intră în fereastra de pe hartă ca HTML: le „curățăm” (fără cod injectat).
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export interface PublicMapItem {
  code: string;
  title: string;
  category: string;
  state: 'open' | 'resolved';
  lat: number;
  lng: number;
  date: string;
}

export function PublicMap({
  slug,
  items,
  center,
  canSupport = true,
  cityItems = [],
}: {
  slug: string;
  items: PublicMapItem[];
  center: { lat: number; lng: number; zoom: number };
  /** „Mă afectează și pe mine” (poate fi oprit de proprietarul platformei). */
  canSupport?: boolean;
  /** Harta orașului: avarii, lucrări, anunțuri etc., ca straturi separate. */
  cityItems?: CityItem[];
}) {
  const t = useTranslations('publicMap');
  const tc = useTranslations('cityMap');
  const kinds = CITY_KINDS.filter((k) => cityItems.some((i) => i.kind === k));
  const [layers, setLayers] = useState<Set<string>>(() => new Set(['reports', ...kinds]));
  const toggle = (key: string) =>
    setLayers((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const cityPoints = useMemo<MapPoint[]>(
    () =>
      cityItems
        .filter((i) => layers.has(i.kind))
        .map((i) => {
          const kind = `${tc(`kind_${i.kind}`)}${i.utility ? ` · ${tc(`utility_${i.utility}`)}` : ''}`;
          return {
            id: i.id,
            lat: i.location.lat,
            lng: i.location.lng,
            state: i.kind,
            radiusMeters: i.radiusMeters,
            label: `${i.title}, ${kind}`,
            popupHtml: `<p class="map-popup__title">${escapeHtml(i.title)}</p>
<p class="map-popup__meta">${escapeHtml(kind)} · ${escapeHtml(tc(`status_${i.status}`))}</p>
<a class="map-popup__link" href="/${slug}/harta/punct/${encodeURIComponent(i.id)}">${escapeHtml(tc('open'))}</a>`,
          };
        }),
    [cityItems, layers, slug, tc],
  );

  const reportPoints = useMemo<MapPoint[]>(
    () =>
      items.map((r) => {
        const state = t(r.state === 'open' ? 'stateOpen' : 'stateResolved');
        const support =
          r.state === 'open' && canSupport
            ? `<a class="map-popup__link" href="/${slug}/sustine/${encodeURIComponent(r.code)}">${escapeHtml(t('support'))}</a>`
            : '';
        return {
          id: r.code,
          lat: r.lat,
          lng: r.lng,
          state: r.state,
          label: `${r.title}, ${state}`,
          popupHtml: `<p class="map-popup__title">${escapeHtml(r.title)}</p>
<p class="map-popup__meta">${escapeHtml(r.category)} · ${escapeHtml(state)} · ${escapeHtml(r.date)}</p>${support}`,
        };
      }),
    [items, slug, t, canSupport],
  );
  const points = useMemo(
    () => [...(layers.has('reports') ? reportPoints : []), ...cityPoints],
    [layers, reportPoints, cityPoints],
  );

  return (
    <div className="stack">
      {kinds.length > 0 && (
        <fieldset className="map-layers">
          <legend className="ui-field__label">{tc('layers')}</legend>
          <label className="map-layers__item">
            <input
              type="checkbox"
              checked={layers.has('reports')}
              onChange={() => toggle('reports')}
            />
            {tc('layerReports')}
          </label>
          {kinds.map((k) => (
            <label key={k} className="map-layers__item">
              <input type="checkbox" checked={layers.has(k)} onChange={() => toggle(k)} />
              <span className={`map-legend__pin ui-pin ui-pin--${k}`} aria-hidden="true" />
              {tc(`kind_${k}`)}
            </label>
          ))}
        </fieldset>
      )}
      <PointsMap
        className="public-map"
        points={points}
        center={center}
        label={t('mapLabel')}
        clusterLabel={(count) => t('cluster', { count })}
        tileUrl={process.env.NEXT_PUBLIC_MAP_TILE_URL || undefined}
      />
      {cityItems.length > 0 && (
        <section className="stack" aria-labelledby="oras-titlu">
          <h2 id="oras-titlu">{tc('listHeading')}</h2>
          <ul className="city-list">
            {cityItems.map((i) => (
              <li key={i.id} className="map-list__item">
                <a href={`/${slug}/harta/punct/${i.id}`} className="map-list__title">
                  {i.title}
                </a>
                <p className="muted">
                  {tc(`kind_${i.kind}`)}
                  {i.utility && <> · {tc(`utility_${i.utility}`)}</>} · {tc(`status_${i.status}`)}
                  {i.address && <> · {i.address}</>}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const CITY_KINDS: CityKind[] = ['outage', 'announcement', 'works', 'investment', 'event', 'place'];
