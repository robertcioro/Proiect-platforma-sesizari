'use client';

import type { MapPoint } from '@sesizo/ui/points';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useMemo, useState } from 'react';
import type { CityKind, MapItem, ReportMapPoint } from '../../../lib/api.server';

// Harta (Leaflet) se încarcă doar în browser.
const PointsMap = dynamic(() => import('@sesizo/ui/points'), {
  ssr: false,
  loading: () => <div className="ui-map reports-map" aria-hidden="true" />,
});

// Textele intră în fereastra de pe hartă ca HTML: le „curățăm” (fără cod injectat).
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const dateFmt = new Intl.DateTimeFormat('ro-RO', {
  timeZone: 'Europe/Bucharest',
  day: 'numeric',
  month: 'long',
});

/** Starea de pe hartă: de validat, în lucru, termen depășit sau rezolvată. */
function stateOf(p: ReportMapPoint): MapPoint['state'] {
  if (p.status === 'resolved') return 'resolved';
  if (p.isOverdue) return 'late';
  if (p.status === 'new') return 'new';
  return 'open';
}

const LEGEND: Array<[MapPoint['state'], string]> = [
  ['new', 'legendNew'],
  ['open', 'legendOpen'],
  ['late', 'legendLate'],
  ['resolved', 'legendResolved'],
];

const CITY_KINDS: CityKind[] = ['outage', 'announcement', 'works', 'investment', 'event', 'place'];

export function ReportsMap({
  points,
  center,
  cityItems = [],
}: {
  points: ReportMapPoint[];
  center: { lat: number; lng: number; zoom: number };
  /** Harta orașului (dacă e pornită): avarii, lucrări etc., ca straturi separate. */
  cityItems?: MapItem[];
}) {
  const t = useTranslations('reportsMap');
  const ts = useTranslations('statuses');
  const tc = useTranslations('cityMap');
  // Straturile pornite: sesizările și fiecare tip al hărții orașului care are puncte.
  const kinds = CITY_KINDS.filter((k) => cityItems.some((i) => i.kind === k));
  const [layers, setLayers] = useState<Set<string>>(() => new Set(['reports', ...kinds]));
  const toggle = (key: string) =>
    setLayers((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const title = (p: ReportMapPoint) => p.title ?? `${p.category} · ${p.code}`;
  const due = (p: ReportMapPoint) =>
    p.status === 'resolved'
      ? ts(p.status)
      : p.isOverdue
        ? t('late')
        : t('due', { date: dateFmt.format(new Date(p.dueAt)) });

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
<p class="map-popup__meta">${escapeHtml(i.address ?? tc('noAddress'))}</p>
<a class="map-popup__link" href="/harta/puncte">${escapeHtml(tc('openItem'))}</a>`,
          };
        }),
    [cityItems, layers, tc],
  );

  const reportPoints = useMemo<MapPoint[]>(
    () =>
      points.map((p) => ({
        id: p.id,
        lat: p.location.lat,
        lng: p.location.lng,
        state: stateOf(p),
        label: `${title(p)}, ${ts(p.status)}${p.isOverdue ? `, ${t('late')}` : ''}`,
        popupHtml: `<p class="map-popup__title">${escapeHtml(title(p))}</p>
<p class="map-popup__meta">${escapeHtml(p.code)} · ${escapeHtml(p.category)}</p>
<p class="map-popup__meta">${escapeHtml(ts(p.status))} · ${escapeHtml(due(p))}</p>
<p class="map-popup__meta">${escapeHtml(p.address ?? t('noAddress'))}</p>
<a class="map-popup__link" href="/?id=${encodeURIComponent(p.id)}">${escapeHtml(t('open'))}</a>`,
      })),
    [points, t, ts],
  );
  const mapPoints = useMemo(
    () => [...(layers.has('reports') ? reportPoints : []), ...cityPoints],
    [layers, reportPoints, cityPoints],
  );

  return (
    <div className="stack">
      {kinds.length > 0 && (
        <fieldset className="map-layers">
          <legend className="ui-visually-hidden">{tc('layers')}</legend>
          <label className="ap-check">
            <input
              type="checkbox"
              checked={layers.has('reports')}
              onChange={() => toggle('reports')}
            />
            {tc('layerReports')}
          </label>
          {kinds.map((k) => (
            <label key={k} className="ap-check">
              <input type="checkbox" checked={layers.has(k)} onChange={() => toggle(k)} />
              <span className={`map-legend__pin ui-pin ui-pin--${k}`} aria-hidden="true" />
              {tc(`kind_${k}`)}
            </label>
          ))}
        </fieldset>
      )}
      <PointsMap
        className="reports-map"
        points={mapPoints}
        center={center}
        label={t('mapLabel')}
        clusterLabel={(count) => t('cluster', { count })}
        tileUrl={process.env.NEXT_PUBLIC_MAP_TILE_URL || undefined}
      />
      <ul className="map-legend" aria-label={t('legend')}>
        {LEGEND.map(([state, key]) => (
          <li key={state}>
            <span className={`map-legend__pin ui-pin ui-pin--${state}`} aria-hidden="true" />
            {t(key)}
          </li>
        ))}
      </ul>
      {points.length > 0 && (
        <details className="reports-map__list">
          <summary>{t('asList')}</summary>
          <ul>
            {points.map((p) => (
              <li key={p.id}>
                <Link href={`/?id=${p.id}`}>{title(p)}</Link>{' '}
                <span className="muted small">
                  {p.code} · {ts(p.status)} · {due(p)} · {p.address ?? t('noAddress')}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
