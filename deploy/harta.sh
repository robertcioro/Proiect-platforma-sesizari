#!/usr/bin/env bash
# Harta României pe serverul nostru (un singur fișier PMTiles, servit de Caddy la /date-harta/).
# Datele: OpenStreetMap, prin construcțiile zilnice Protomaps (https://build.protomaps.com).
# Rulează din /opt/sesizo:  ./harta.sh            (România, ~1–2 GB, câteva minute)
#                           ./harta.sh 21.1,45.65,21.45,46.25   (doar o zonă, pentru probă)
# Se poate rula din nou oricând (ex. o dată la câteva luni): fișierul vechi se înlocuiește
# abia după ce cel nou e descărcat complet și verificat.
set -euo pipefail

BBOX="${1:-20.22,43.62,29.75,48.27}"
DIR="$(cd "$(dirname "$0")" && pwd)/harta"
TOOL="protomaps/go-pmtiles:v1.31.2"

mkdir -p "$DIR"
LATEST="$(curl -fsS https://build-metadata.protomaps.dev/builds.json \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)[-1]["key"])')"
echo "Descarc din construcția ${LATEST}, zona ${BBOX}…"

docker run --rm -v "$DIR":/data "$TOOL" extract \
  "https://build.protomaps.com/$LATEST" /data/romania.pmtiles.nou \
  --bbox="$BBOX" --maxzoom=15
# Verificare: fișierul se deschide și are antetul corect.
docker run --rm -v "$DIR":/data "$TOOL" show /data/romania.pmtiles.nou >/dev/null

mv -f "$DIR/romania.pmtiles.nou" "$DIR/romania.pmtiles"
chmod 644 "$DIR/romania.pmtiles"
echo "Gata: $(du -h "$DIR/romania.pmtiles" | cut -f1) în $DIR/romania.pmtiles"
