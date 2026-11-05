'use client';

import type { MapPoint } from '@sesizo/ui/points';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useMemo } from 'react';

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
}: {
  slug: string;
  items: PublicMapItem[];
  center: { lat: number; lng: number; zoom: number };
  /** „Mă afectează și pe mine” (poate fi oprit de proprietarul platformei). */
  canSupport?: boolean;
}) {
  const t = useTranslations('publicMap');
  const points = useMemo<MapPoint[]>(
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

  return (
    <PointsMap
      className="public-map"
      points={points}
      center={center}
      label={t('mapLabel')}
      clusterLabel={(count) => t('cluster', { count })}
      tileUrl={process.env.NEXT_PUBLIC_MAP_TILE_URL || undefined}
    />
  );
}
