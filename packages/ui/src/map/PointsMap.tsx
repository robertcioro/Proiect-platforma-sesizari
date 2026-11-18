'use client';

import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { addBaseLayer, DEFAULT_TILES } from './tiles';
import type { LatLng } from './MapView';

/*
 * Harta cu sesizări (publică și din panou): câte un punct pentru fiecare.
 * Starea se vede din culoare ȘI din formă (punct = de validat, cerc gol = în lucru, semnul
 * exclamării = termen depășit, bifă = rezolvată),
 * ca să nu depindă doar de culoare. Punctele se pot alege și de la tastatură (Tab, Enter).
 * Aceleași informații sunt și într-o listă lângă hartă.
 * Se încarcă doar în browser (next/dynamic cu { ssr: false }).
 */

/** Punctele primăriei de pe harta orașului (fiecare cu culoarea și semnul lui). */
export type CityKind = 'outage' | 'announcement' | 'works' | 'investment' | 'event' | 'place';

export interface MapPoint extends LatLng {
  id: string;
  /**
   * Sesizări: new = de validat (panou), open = în lucru, late = termen depășit (panou),
   * resolved = rezolvată. Harta orașului: tipul punctului.
   */
  state: 'new' | 'open' | 'late' | 'resolved' | CityKind;
  /** Zona afectată (cerc), în metri: avarii, lucrări. */
  radiusMeters?: number | null;
  /** Numele punctului pentru cititoarele de ecran (ex. „Groapă în carosabil, în lucru”). */
  label: string;
  /** Conținutul ferestrei care se deschide la alegere (HTML deja „curățat”). */
  popupHtml: string;
}

export interface PointsMapProps {
  points: MapPoint[];
  center: LatLng & { zoom: number };
  label: string;
  /** Numele unui grup de puncte apropiate, ex. „7 sesizări aici. Apasă ca să le vezi.” */
  clusterLabel?: (count: number) => string;
  className?: string;
  tileUrl?: string;
  attribution?: string;
}

const CHECK =
  '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const BANG =
  '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M12 5v8M12 18v.5" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round"/></svg>';
const DOT =
  '<svg viewBox="0 0 24 24" width="10" height="10" aria-hidden="true"><circle cx="12" cy="12" r="7" fill="#fff"/></svg>';
// Semnele punctelor orașului (albe, pe culoarea tipului): culoarea nu e singura diferență.
const glyph = (d: string) =>
  `<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="${d}" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const GLYPHS: Record<MapPoint['state'], string> = {
  new: DOT,
  open: '',
  late: BANG,
  resolved: CHECK,
  outage: glyph('M13 3L6 13h5l-1 8 7-10h-5z'),
  announcement: glyph('M4 10v4h3l5 4V6L7 10zM16 9a4 4 0 010 6'),
  works: glyph('M4 20l7-7M14 4l6 6-3 3-6-6zM9 11l4 4'),
  investment: glyph('M4 20h16M6 20V10l6-5 6 5v10M10 20v-5h4v5'),
  event: glyph('M5 6h14v14H5zM5 10h14M9 3v4M15 3v4'),
  place: glyph('M12 21s-6-6-6-11a6 6 0 0112 0c0 5-6 11-6 11zM12 10h.01'),
};
// Culoarea zonei (cercul), aceeași cu a punctului; fixă (harta rămâne luminoasă și noaptea).
const AREA: Partial<Record<MapPoint['state'], string>> = {
  outage: '#b42318',
  announcement: '#1849a9',
  works: '#b54708',
  investment: '#0b6b5d',
  event: '#6941c6',
  place: '#344054',
};

function icon(state: MapPoint['state']) {
  return L.divIcon({
    className: `ui-pin ui-pin--${state}`,
    html: GLYPHS[state],
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    popupAnchor: [0, -12],
  });
}

// Punctele mai apropiate de atât (în pixeli, pe ecran) se grupează într-o bulă cu număr.
const CLUSTER_PX = 48;

function clusterIcon(count: number) {
  const size = count < 10 ? 40 : count < 100 ? 48 : 56;
  return L.divIcon({
    className: 'ui-cluster',
    html: `<span>${count}</span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

export function PointsMap({
  points,
  center,
  label,
  clusterLabel = (n) => String(n),
  className,
  tileUrl = DEFAULT_TILES,
  attribution,
}: PointsMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const map = L.map(containerRef.current, {
      center: [center.lat, center.lng],
      zoom: center.zoom,
      scrollWheelZoom: false, // nu „fură” derularea paginii
      // Fereastra punctului apare direct, fără apariție treptată (text lizibil imediat).
      fadeAnimation: false,
    });
    map.attributionControl.setPrefix(false);
    addBaseLayer(map, tileUrl, attribution);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // Harta se creează o singură dată; punctele se redesenează în efectul de mai jos.
  }, []);

  /** Desenează punctele: cele apropiate (la zoomul curent) se adună într-o bulă cu număr. */
  const drawRef = useRef<() => void>(() => {});
  drawRef.current = () => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const zoom = map.getZoom();
    const cells = new Map<string, MapPoint[]>();
    for (const p of points) {
      const xy = map.project([p.lat, p.lng], zoom);
      const key = `${Math.floor(xy.x / CLUSTER_PX)}:${Math.floor(xy.y / CLUSTER_PX)}`;
      cells.set(key, [...(cells.get(key) ?? []), p]);
    }
    for (const group of cells.values()) {
      if (group.length === 1 || zoom >= 18) {
        for (const p of group) {
          if (p.radiusMeters) {
            // Zona afectată: doar decor (punctul are deja eticheta pentru cititoarele de ecran).
            L.circle([p.lat, p.lng], {
              radius: p.radiusMeters,
              color: AREA[p.state] ?? '#1849a9',
              weight: 2,
              fillOpacity: 0.12,
              interactive: false,
            }).addTo(layer);
          }
          L.marker([p.lat, p.lng], {
            icon: icon(p.state),
            title: p.label,
            alt: p.label,
            keyboard: true,
            riseOnHover: true,
          })
            .bindPopup(p.popupHtml, { maxWidth: 260 })
            .addTo(layer);
        }
        continue;
      }
      const bounds = L.latLngBounds(group.map((p) => [p.lat, p.lng] as [number, number]));
      const c = bounds.getCenter();
      L.marker(c, {
        icon: clusterIcon(group.length),
        title: clusterLabel(group.length),
        alt: clusterLabel(group.length),
        keyboard: true,
      })
        .on('click', () => map.fitBounds(bounds.pad(0.3), { maxZoom: 18 }))
        .addTo(layer);
    }
  };

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const redraw = () => drawRef.current();
    map.on('zoomend', redraw);
    return () => {
      map.off('zoomend', redraw);
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (points.length > 0) {
      const bounds = L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number]));
      map.fitBounds(bounds.pad(0.15), { maxZoom: 16, animate: false });
    } else {
      map.setView([center.lat, center.lng], center.zoom, { animate: false });
    }
    drawRef.current();
  }, [points, center.lat, center.lng, center.zoom]);

  return (
    <div className={['ui-map', className].filter(Boolean).join(' ')}>
      <div ref={containerRef} className="ui-map__canvas" role="region" aria-label={label} />
    </div>
  );
}

export default PointsMap;
