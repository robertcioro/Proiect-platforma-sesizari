'use client';

import dynamic from 'next/dynamic';

// Harta (Leaflet) se încarcă doar în browser.
const MapView = dynamic(() => import('@sesizo/ui/map'), {
  ssr: false,
  loading: () => <div className="ui-map detail__map" aria-hidden="true" />,
});

export function DetailMap({ lat, lng, label }: { lat: number; lng: number; label: string }) {
  return (
    <MapView
      className="detail__map"
      center={{ lat, lng }}
      zoom={16}
      label={label}
      tileUrl={process.env.NEXT_PUBLIC_MAP_TILE_URL || undefined}
    />
  );
}
