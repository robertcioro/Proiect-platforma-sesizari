#!/usr/bin/env bash
# Publică o versiune pe acest server (rulat de GitHub, prin SSH, ca utilizatorul sesizo):
#   bash deploy.sh <versiune> [registru]
# 1. copie de siguranță locală; 2. pachetele noi; 3. migrații + pornire; 4. verificare;
# 5. dacă verificarea nu trece în 2 minute: revine singur la versiunea de dinainte.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"
VERSION="${1:?Folosire: bash deploy.sh <versiune> [registru]}"
REGISTRY="${2:-}"
ENV_FILE=.env
compose() { docker compose --env-file "$ENV_FILE" "$@"; }
current() { grep '^SESIZO_VERSION=' "$ENV_FILE" | cut -d= -f2; }
set_version() { sed -i "s/^SESIZO_VERSION=.*/SESIZO_VERSION=$1/" "$ENV_FILE"; }
if [[ -n "$REGISTRY" ]]; then
  sed -i "s#^SESIZO_REGISTRY=.*#SESIZO_REGISTRY=$REGISTRY#" "$ENV_FILE"
fi
# shellcheck disable=SC1090
set -a && . "./$ENV_FILE" && set +a

if grep -q 'COMPLETEAZĂ' "$ENV_FILE"; then
  echo "Setările nu sunt complete (.env mai conține COMPLETEAZĂ)." >&2
  exit 1
fi

ready() {
  for _ in $(seq 1 60); do
    if curl -sf -m 5 --resolve "${PUBLIC_DOMAIN}:443:127.0.0.1" \
      "https://${PUBLIC_DOMAIN}/api/health/ready" >/dev/null &&
      curl -sf -m 5 --resolve "${STAFF_DOMAIN}:443:127.0.0.1" \
        "https://${STAFF_DOMAIN}/login" >/dev/null &&
      curl -sf -m 5 --resolve "${SITE_DOMAIN}:443:127.0.0.1" \
        "https://${SITE_DOMAIN}/" >/dev/null; then
      return 0
    fi
    sleep 2
  done
  return 1
}

PREVIOUS="$(current)"
echo "Versiunea de acum: ${PREVIOUS:-niciuna} → noua: $VERSION"

# Sarcinile programate (copii, probă de restaurare, supraveghere).
mkdir -p "$HOME/.config/systemd/user"
cp systemd/*.service systemd/*.timer "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemctl --user enable --now sesizo-backup.timer sesizo-restore-test.timer sesizo-watch.timer

if [[ -n "$PREVIOUS" ]] && compose ps --status running --services | grep -q '^db$'; then
  echo "Copie de siguranță înainte de publicare…"
  bash backup.sh --local
fi

set_version "$VERSION"
# Harta României (fișier mare, descărcat o dată cu ./harta.sh): fără ea, hărțile apar goale.
mkdir -p harta
if [[ ! -f harta/romania.pmtiles ]]; then
  echo "ATENȚIE: lipsește harta (harta/romania.pmtiles). Rulează o dată: cd /opt/sesizo && ./harta.sh"
fi

compose pull --quiet
compose up -d --remove-orphans --wait-timeout 180 || true

if ready; then
  echo "✓ Versiunea $VERSION funcționează."
  docker image prune -af --filter "until=168h" >/dev/null || true
  exit 0
fi

echo "✗ Versiunea $VERSION nu răspunde corect." >&2
if [[ -n "$PREVIOUS" ]]; then
  echo "Revin la $PREVIOUS…" >&2
  set_version "$PREVIOUS"
  compose up -d --remove-orphans || true
  ready && echo "Revenit la $PREVIOUS (funcționează)." >&2
  bash notify.sh "Publicarea versiunii $VERSION a eșuat" \
    "Platforma a revenit singură la versiunea $PREVIOUS. Detalii în GitHub (Actions)." || true
fi
exit 1
