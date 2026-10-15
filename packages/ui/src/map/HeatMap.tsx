'use client';

import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import type { LatLng } from './MapView';

/*
 * Harta zonelor problematice: sesizările sunt grupate în pătrate de ~200 m;
 * cu cât sunt mai multe sesizări într-un pătrat, cu atât culoarea e mai închisă.
 * Se încarcă doar în browser (next/dynamic cu { ssr: false }).
 *
 * Harta e doar o imagine de ansamblu: aceleași cifre sunt și într-un tabel lângă ea
 * (pentru cititoarele de ecran și pentru cine nu poate folosi harta).
 */

export interface HeatCell extends LatLng {
  count: number;
}

export interface HeatMapProps {
  cells: HeatCell[];
  /** Mărimea unui pătrat, în grade (aceeași cu cea folosită la grupare pe server). */
  cellSize: { lat: number; lng: number };
  /** Unde se deschide harta când nu există puncte. */
  center: LatLng & { zoom: number };
  /** Culorile treptelor, de la puțin la mult (aceeași nuanță, din ce în ce mai închisă). */
  ramp: readonly string[];
  /** Treapta (0…ramp.length-1) pentru un număr de sesizări. */
  stepFor: (count: number) => number;
  /** Textul afișat la trecerea cu mouse-ul / atingere peste un pătrat. */
  describe: (count: number) => string;
  label: string;
  className?: string;
  tileUrl?: string;
  attribution?: string;
}

const DEFAULT_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const DEFAULT_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

export function HeatMap({
  cells,
  cellSize,
  center,
  ramp,
  stepFor,
  describe,
  label,
  className,
  tileUrl = DEFAULT_TILES,
  attribution = DEFAULT_ATTRIBUTION,
}: HeatMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const map = L.map(containerRef.current, {
      center: [center.lat, center.lng],
      zoom: center.zoom,
      scrollWheelZoom: false, // nu „fură” derularea paginii
      attributionControl: true,
    });
    map.attributionControl.setPrefix(false);
    L.tileLayer(tileUrl, { attribution, maxZoom: 19 }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // Harta se creează o singură dată; pătratele se redesenează în efectul de mai jos.
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    // Cele mai dese zone se desenează ultimele, ca să fie deasupra.
    for (const c of [...cells].sort((a, b) => a.count - b.count)) {
      const halfLat = cellSize.lat / 2;
      const halfLng = cellSize.lng / 2;
      const color = ramp[Math.min(ramp.length - 1, Math.max(0, stepFor(c.count)))]!;
      L.rectangle(
        [
          [c.lat - halfLat, c.lng - halfLng],
          [c.lat + halfLat, c.lng + halfLng],
        ],
        // Contur alb de 2px: pătratele alăturate rămân distincte.
        { color: '#ffffff', weight: 2, fillColor: color, fillOpacity: 0.85, interactive: true },
      )
        .bindTooltip(describe(c.count), { sticky: true })
        .addTo(layer);
    }
    if (cells.length > 0) {
      const bounds = L.latLngBounds(cells.map((c) => [c.lat, c.lng] as [number, number]));
      map.fitBounds(bounds.pad(0.2), { maxZoom: 16, animate: false });
    } else {
      map.setView([center.lat, center.lng], center.zoom, { animate: false });
    }
  }, [
    cells,
    cellSize.lat,
    cellSize.lng,
    ramp,
    stepFor,
    describe,
    center.lat,
    center.lng,
    center.zoom,
  ]);

  return (
    <div className={['ui-map', className].filter(Boolean).join(' ')}>
      <div ref={containerRef} className="ui-map__canvas" role="region" aria-label={label} />
    </div>
  );
}

export default HeatMap;
