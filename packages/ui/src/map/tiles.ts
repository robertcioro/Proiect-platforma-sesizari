import L from 'leaflet';

/*
 * Fundalul hărții, comun tuturor hărților. Adresa vine din NEXT_PUBLIC_MAP_TILE_URL:
 * - un șablon de imagini („…/{z}/{x}/{y}.png”): imaginile vin de la acel server
 *   (implicit OpenStreetMap public, doar pentru dezvoltare);
 * - un fișier „.pmtiles” (ex. „/date-harta/romania.pmtiles”): harta României stă pe serverul
 *   nostru, ca un singur fișier, și browserul o desenează (fără serviciu extern).
 */

export const DEFAULT_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const DEFAULT_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const PMTILES_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · <a href="https://protomaps.com">Protomaps</a>';

/** Harta e un fișier PMTiles (pe serverul nostru), nu un server de imagini. */
export function isPmtiles(url: string | undefined): boolean {
  return Boolean(url && /\.pmtiles(\?|$)/.test(url));
}

/** Adaugă fundalul pe hartă. Pentru PMTiles, biblioteca se încarcă doar când e nevoie. */
export function addBaseLayer(map: L.Map, tileUrl = DEFAULT_TILES, attribution?: string) {
  if (!isPmtiles(tileUrl)) {
    L.tileLayer(tileUrl, { attribution: attribution ?? DEFAULT_ATTRIBUTION, maxZoom: 19 }).addTo(
      map,
    );
    return;
  }
  // Biblioteca folosește Leaflet din „window.L”.
  (globalThis as { L?: typeof L }).L = L;
  // Harta poate fi închisă până se încarcă biblioteca (ex. pagina s-a schimbat).
  let removed = false;
  map.once('unload', () => {
    removed = true;
  });
  void import('protomaps-leaflet').then(({ leafletLayer }) => {
    if (removed) return;
    const layer = leafletLayer({
      url: tileUrl,
      flavor: 'light',
      lang: 'ro',
      attribution: attribution ?? PMTILES_ATTRIBUTION,
      // Fișierul are date până la nivelul 15; mai aproape, se mărește desenul.
      maxDataZoom: 15,
    }) as unknown as L.Layer;
    layer.addTo(map);
    // Fundalul stă sub puncte.
    (layer as unknown as { bringToBack?: () => void }).bringToBack?.();
  });
}
