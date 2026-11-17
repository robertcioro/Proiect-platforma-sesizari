'use client';

import type { MapPoint } from '@sesizo/ui/points';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useMemo } from 'react';
import type { FieldTask } from '../../../lib/api.server';
import { navigationUrl } from '../../../lib/format';

// Harta (Leaflet) se încarcă doar în browser.
const PointsMap = dynamic(() => import('@sesizo/ui/points'), {
  ssr: false,
  loading: () => <div className="ui-map field-map" aria-hidden="true" />,
});

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Lucrările pe hartă (echipa de teren): din fereastra punctului, „Deschide” sau „Navighează”. */
export function FieldMap({
  tasks,
  center,
}: {
  tasks: FieldTask[];
  center: { lat: number; lng: number; zoom: number };
}) {
  const t = useTranslations('field');
  const tm = useTranslations('reportsMap');
  const points = useMemo<MapPoint[]>(
    () =>
      tasks.map((task) => ({
        id: task.id,
        lat: task.location.lat,
        lng: task.location.lng,
        state: task.isOverdue ? 'late' : 'open',
        label: `${task.title}${task.isOverdue ? `, ${tm('late')}` : ''}`,
        popupHtml: `<p class="map-popup__title">${escapeHtml(task.title)}</p>
<p class="map-popup__meta">${escapeHtml(task.code)} · ${escapeHtml(task.category)}</p>
<p class="map-popup__meta">${escapeHtml(task.address ?? tm('noAddress'))}</p>
<p class="map-popup__actions"><a class="map-popup__link" href="/teren/${encodeURIComponent(task.id)}">${escapeHtml(t('open'))}</a>
<a class="map-popup__link" href="${escapeHtml(navigationUrl(task.location.lat, task.location.lng))}" target="_blank" rel="noopener noreferrer">${escapeHtml(t('navigate'))}</a></p>`,
      })),
    [tasks, t, tm],
  );
  return (
    <div className="stack">
      <PointsMap
        className="field-map"
        points={points}
        center={center}
        label={t('mapLabel')}
        clusterLabel={(count) => tm('cluster', { count })}
        tileUrl={process.env.NEXT_PUBLIC_MAP_TILE_URL || undefined}
      />
      <ul className="map-legend" aria-label={tm('legend')}>
        <li>
          <span className="map-legend__pin ui-pin ui-pin--open" aria-hidden="true" />
          {tm('legendOpen')}
        </li>
        <li>
          <span className="map-legend__pin ui-pin ui-pin--late" aria-hidden="true" />
          {tm('legendLate')}
        </li>
      </ul>
    </div>
  );
}
