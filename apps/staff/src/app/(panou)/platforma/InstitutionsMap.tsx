'use client';

import type { MapPoint } from '@sesizo/ui/points';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useMemo } from 'react';

// Harta (Leaflet) se încarcă doar în browser.
const PointsMap = dynamic(() => import('@sesizo/ui/points'), {
  ssr: false,
  loading: () => <div className="ui-map platform-dash__map" aria-hidden="true" />,
});

const ROMANIA = { lat: 45.9432, lng: 24.9668, zoom: 6 };

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Instituțiile pe harta țării, cu sesizările din perioada aleasă (în fereastra fiecărui punct). */
export function InstitutionsMap({
  items,
}: {
  items: Array<{
    id: string;
    name: string;
    received: number;
    open: number;
    map: { lat: number; lng: number } | null;
  }>;
}) {
  const t = useTranslations('platformDashboard');
  const points = useMemo<MapPoint[]>(
    () =>
      items
        .filter((i) => i.map)
        .map((i) => ({
          id: i.id,
          lat: i.map!.lat,
          lng: i.map!.lng,
          state: i.open > 0 ? 'open' : 'resolved',
          label: t('mapPoint', { name: i.name, received: i.received, open: i.open }),
          popupHtml: `<strong>${escapeHtml(i.name)}</strong><br>${escapeHtml(
            t('mapPopup', { received: i.received, open: i.open }),
          )}`,
        })),
    [items, t],
  );
  return (
    <PointsMap
      className="platform-dash__map"
      points={points}
      center={ROMANIA}
      label={t('mapLabel')}
      clusterLabel={(count) => t('mapCluster', { count })}
      tileUrl={process.env.NEXT_PUBLIC_MAP_TILE_URL || undefined}
    />
  );
}
