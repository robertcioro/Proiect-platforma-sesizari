'use client';

import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import type { LatLng } from './MapView';

/*
 * Harta publică cu sesizări: câte un punct pentru fiecare.
 * Starea se vede din culoare ȘI din formă (cerc gol = în lucru, bifă = rezolvată),
 * ca să nu depindă doar de culoare. Punctele se pot alege și de la tastatură (Tab, Enter).
 * Aceleași informații sunt și într-o listă lângă hartă.
 * Se încarcă doar în browser (next/dynamic cu { ssr: false }).
 */

export interface MapPoint extends LatLng {
  id: string;
  state: 'open' | 'resolved';
  /** Numele punctului pentru cititoarele de ecran (ex. „Groapă în carosabil, în lucru”). */
  label: string;
  /** Conținutul ferestrei care se deschide la alegere (HTML deja „curățat”). */
  popupHtml: string;
}

export interface PointsMapProps {
  points: MapPoint[];
  center: LatLng & { zoom: number };
  label: string;
  className?: string;
  tileUrl?: string;
  attribution?: string;
}

const DEFAULT_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const DEFAULT_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

const CHECK =
  '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function icon(state: MapPoint['state']) {
  return L.divIcon({
    className: `ui-pin ui-pin--${state}`,
    html: state === 'resolved' ? CHECK : '',
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    popupAnchor: [0, -12],
  });
}

export function PointsMap({
  points,
  center,
  label,
  className,
  tileUrl = DEFAULT_TILES,
  attribution = DEFAULT_ATTRIBUTION,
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
    L.tileLayer(tileUrl, { attribution, maxZoom: 19 }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // Harta se creează o singură dată; punctele se redesenează în efectul de mai jos.
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    for (const p of points) {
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
    if (points.length > 0) {
      const bounds = L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number]));
      map.fitBounds(bounds.pad(0.15), { maxZoom: 16, animate: false });
    } else {
      map.setView([center.lat, center.lng], center.zoom, { animate: false });
    }
  }, [points, center.lat, center.lng, center.zoom]);

  return (
    <div className={['ui-map', className].filter(Boolean).join(' ')}>
      <div ref={containerRef} className="ui-map__canvas" role="region" aria-label={label} />
    </div>
  );
}

export default PointsMap;
