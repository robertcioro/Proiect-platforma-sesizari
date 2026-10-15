'use client';

import type { HeatCell } from '@sesizo/ui/heatmap';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useCallback } from 'react';

// Harta (Leaflet) se încarcă doar în browser.
const HeatMap = dynamic(() => import('@sesizo/ui/heatmap'), {
  ssr: false,
  loading: () => <div className="ui-map zones__map" aria-hidden="true" />,
});

// O singură nuanță (albastru), de la deschis la închis: mai închis = mai multe sesizări.
// Treptele sunt verificate pentru contrast pe fundal alb și pentru daltonism.
const RAMP = ['#86b6ef', '#3987e5', '#1c5cab', '#0d366b'] as const;
// Aceeași rețea ca pe server (ST_SnapToGrid 0.0025 × 0.0018 grade ≈ 200 m).
const CELL = { lat: 0.0018, lng: 0.0025 };
const coord = new Intl.NumberFormat('ro-RO', {
  minimumFractionDigits: 4,
  maximumFractionDigits: 4,
});

export function ZonesMap({
  cells,
  center,
}: {
  cells: HeatCell[];
  center: { lat: number; lng: number; zoom: number };
}) {
  const t = useTranslations('dashboard');
  const max = Math.max(1, ...cells.map((c) => c.count));
  const stepFor = useCallback(
    (count: number) => Math.min(RAMP.length - 1, Math.ceil((count / max) * RAMP.length) - 1),
    [max],
  );
  const describe = useCallback((count: number) => t('zoneTooltip', { count }), [t]);

  return (
    <div className="zones">
      <HeatMap
        className="zones__map"
        cells={cells}
        cellSize={CELL}
        center={center}
        ramp={RAMP}
        stepFor={stepFor}
        describe={describe}
        label={t('mapLabel')}
        tileUrl={process.env.NEXT_PUBLIC_MAP_TILE_URL || undefined}
      />
      <div className="zones__legend">
        <span>{t('legendFew')}</span>
        <span className="ramp" aria-hidden="true">
          {RAMP.map((c) => (
            <span key={c} style={{ background: c }} />
          ))}
        </span>
        <span>{t('legendMany')}</span>
        {cells.length > 0 && <span className="muted">· {t('legendMax', { count: max })}</span>}
      </div>
      {cells.length === 0 ? (
        <p className="muted">{t('noZones')}</p>
      ) : (
        <details className="as-table">
          <summary>{t('showZonesTable')}</summary>
          <div className="table-scroll" tabIndex={0} role="region" aria-label={t('zonesTitle')}>
            <table className="reports-table">
              <caption className="ui-visually-hidden">{t('zonesTitle')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('colZone')}</th>
                  <th scope="col" className="num">
                    {t('colReports')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {cells.slice(0, 10).map((c) => (
                  <tr key={`${c.lat},${c.lng}`}>
                    <td>
                      {t('zoneAround', { lat: coord.format(c.lat), lng: coord.format(c.lng) })}
                    </td>
                    <td className="num">{c.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
