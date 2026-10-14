'use client';

import type { LatLng } from '@sesizo/ui/map';
import dynamic from 'next/dynamic';

// Leaflet are nevoie de browser: harta se încarcă doar pe client.
const MapView = dynamic(() => import('@sesizo/ui/map'), {
  ssr: false,
  loading: () => <div className="ui-map form-map" aria-hidden="true" />,
});

export function LocationMap(props: {
  center: LatLng;
  zoom: number;
  label: string;
  onCenterChange: (c: LatLng) => void;
}) {
  return (
    <MapView
      className="form-map"
      center={props.center}
      zoom={props.zoom}
      label={props.label}
      onCenterChange={props.onCenterChange}
      tileUrl={process.env.NEXT_PUBLIC_MAP_TILE_URL || undefined}
    />
  );
}
