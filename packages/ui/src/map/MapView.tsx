'use client';

import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { useEffect, useRef } from 'react';

/*
 * Hartă (Leaflet). Se încarcă doar în browser: în aplicații se importă cu
 * next/dynamic și { ssr: false }.
 *
 * Două moduri:
 * - „alegere” (onCenterChange): pinul stă fix în mijloc, cetățeanul mută harta (cu degetul,
 *   mouse-ul sau săgețile de pe tastatură). Punctul ales = centrul hărții. Merge și fără mouse.
 * - „afișare” (fără onCenterChange): harta nu se mișcă, pinul arată un punct.
 *
 * Plăcile hărții: în dezvoltare OpenStreetMap public; în producție un furnizor configurat
 * (NEXT_PUBLIC_MAP_TILE_URL), conform politicii de utilizare OSM.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

export interface MapViewProps {
  center: LatLng;
  zoom?: number;
  /** Etichetă pentru cititoarele de ecran (ce e harta și cum se folosește). */
  label: string;
  /** Mod „alegere”: chemat după ce utilizatorul mută harta. */
  onCenterChange?: (center: LatLng) => void;
  className?: string;
  tileUrl?: string;
  attribution?: string;
}

const DEFAULT_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const DEFAULT_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

export function MapView({
  center,
  zoom = 16,
  label,
  onCenterChange,
  className,
  tileUrl = DEFAULT_TILES,
  attribution = DEFAULT_ATTRIBUTION,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const programmaticMove = useRef(false);
  const onChangeRef = useRef(onCenterChange);
  onChangeRef.current = onCenterChange;
  const picking = Boolean(onCenterChange);

  // Creare o singură dată.
  useEffect(() => {
    if (!containerRef.current) return;
    const map = L.map(containerRef.current, {
      center: [center.lat, center.lng],
      zoom,
      dragging: picking,
      scrollWheelZoom: false, // nu „fură” derularea paginii
      touchZoom: picking,
      doubleClickZoom: picking,
      boxZoom: false,
      keyboard: picking,
      zoomControl: picking,
      attributionControl: true,
    });
    map.attributionControl.setPrefix(false);
    L.tileLayer(tileUrl, { attribution, maxZoom: 19 }).addTo(map);

    map.on('moveend', () => {
      if (programmaticMove.current) {
        programmaticMove.current = false;
        return;
      }
      const c = map.getCenter();
      onChangeRef.current?.({ lat: c.lat, lng: c.lng });
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // Harta se creează o singură dată; centrul se actualizează în efectul de mai jos.
  }, []);

  // Centru schimbat din afară (ex. după GPS): mutare fără a raporta „utilizatorul a mutat harta”.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const current = map.getCenter();
    if (Math.abs(current.lat - center.lat) < 1e-7 && Math.abs(current.lng - center.lng) < 1e-7)
      return;
    programmaticMove.current = true;
    map.setView([center.lat, center.lng], Math.max(map.getZoom(), zoom), { animate: false });
  }, [center.lat, center.lng, zoom]);

  return (
    <div className={['ui-map', className].filter(Boolean).join(' ')}>
      <div ref={containerRef} className="ui-map__canvas" role="region" aria-label={label} />
      {/* Pinul e desenat peste hartă, fix în mijloc. */}
      <svg className="ui-map__pin" viewBox="0 0 32 44" aria-hidden="true" focusable="false">
        <path
          d="M16 0C7.2 0 0 7 0 15.7 0 27.5 16 44 16 44s16-16.5 16-28.3C32 7 24.8 0 16 0z"
          fill="var(--color-action)"
        />
        <circle cx="16" cy="15.5" r="6" fill="#fff" />
      </svg>
    </div>
  );
}

export default MapView;
