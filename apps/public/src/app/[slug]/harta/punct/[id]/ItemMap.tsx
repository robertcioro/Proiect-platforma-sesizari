'use client';

import dynamic from 'next/dynamic';

// Harta (Leaflet) se încarcă doar în browser.
const MapView = dynamic(() => import('@sesizo/ui/map'), {
  ssr: false,
  loading: () => <div className="ui-map city-item-map" aria-hidden="true" />,
});

/** Locul punctului, pe o hartă mică (doar afișare). */
export function ItemMap({
  location,
  label,
}: {
  location: { lat: number; lng: number };
  label: string;
}) {
  return (
    <MapView
      className="city-item-map"
      center={location}
      zoom={16}
      label={label}
      tileUrl={process.env.NEXT_PUBLIC_MAP_TILE_URL || undefined}
    />
  );
}
