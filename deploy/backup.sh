#!/usr/bin/env bash
# Copia de siguranță a platformei: baza de date + pozele, criptate, trimise în altă locație.
#   bash backup.sh            # copia zilnică (pornită de un temporizator systemd, la 03:15)
#   bash backup.sh --local    # doar pe server, fără trimitere (înaintea unei publicări)
#
# - Criptare: AES-256 (gpg), cu fraza BACKUP_PASSPHRASE din .env. Fără frază, copia nu se poate citi:
#   nici furnizorul de stocare, nici cineva care ar fura fișierul nu vede datele.
# - Destinația (BACKUP_TARGET, de exemplu u123456@u123456.your-storagebox.de) e un spațiu Hetzner
#   din ALTĂ locație decât serverul. Se păstrează ultimele 30 de copii zilnice.
# - Pe server rămân ultimele 3 copii (pentru o restaurare rapidă).
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"
ENV_FILE="${SESIZO_ENV_FILE:-.env}"
# shellcheck disable=SC1090
set -a && . "./$ENV_FILE" && set +a
: "${BACKUP_PASSPHRASE:?Lipsește BACKUP_PASSPHRASE în .env}"

MODE="${1:-}"
STAMP="$(date -u +%Y-%m-%dT%H%M%SZ)"
LOCAL_DIR="$DIR/backups"
KEEP_LOCAL=3
KEEP_REMOTE=30
mkdir -p "$LOCAL_DIR"
chmod 700 "$LOCAL_DIR"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# Criptarea: gpg de pe server; dacă lipsește (ex. pe laptop, la probă), cel din pachetul bazei.
umask 077
printf '%s' "$BACKUP_PASSPHRASE" >"$WORK/.pass"
gpg_run() {
  if command -v gpg >/dev/null 2>&1; then
    gpg --homedir "$WORK/.gnupg" --passphrase-file "$WORK/.pass" "$@"
  else
    docker run --rm -i --network none -v "$WORK:/work" --entrypoint sh \
      "${SESIZO_REGISTRY:-sesizo}/db:${SESIZO_VERSION:-local}" -c \
      'mkdir -p -m 700 /tmp/g && exec gpg --homedir /tmp/g --passphrase-file /work/.pass "$@"' _ "$@"
  fi
}
mkdir -p "$WORK/.gnupg"

compose() { docker compose --env-file "$ENV_FILE" "$@"; }

echo "Baza de date…"
compose exec -T db pg_dump -U sesizo_owner -d sesizo --format=custom --no-owner >"$WORK/db.dump"
echo "Pozele…"
compose exec -T api tar -C /data -cf - uploads >"$WORK/uploads.tar"
printf '{"created":"%s","version":"%s","role":"%s"}\n' \
  "$STAMP" "${SESIZO_VERSION:-}" "${SESIZO_ROLE:-}" >"$WORK/info.json"

FILE="$LOCAL_DIR/sesizo-$STAMP.tar.gpg"
tar -C "$WORK" -cf - db.dump uploads.tar info.json |
  gpg_run --batch --yes --quiet --pinentry-mode loopback --symmetric --cipher-algo AES256 \
    --output - >"$FILE"
chmod 600 "$FILE"
echo "Copie: $FILE ($(du -h "$FILE" | cut -f1))"

# Pe server: doar ultimele copii.
ls -1t "$LOCAL_DIR"/sesizo-*.tar.gpg | tail -n +$((KEEP_LOCAL + 1)) | xargs -r rm -f

if [[ "$MODE" != "--local" ]]; then
  : "${BACKUP_TARGET:?Lipsește BACKUP_TARGET în .env (spațiul de stocare din altă locație)}"
  SSH=(ssh -p 23 -i "$HOME/.ssh/backup_key" -o BatchMode=yes -o StrictHostKeyChecking=accept-new)
  echo "Trimit în altă locație…"
  "${SSH[@]}" "$BACKUP_TARGET" mkdir -p sesizo >/dev/null 2>&1 || true
  scp -P 23 -i "$HOME/.ssh/backup_key" -o BatchMode=yes -q "$FILE" "$BACKUP_TARGET:sesizo/"
  # Păstrăm ultimele KEEP_REMOTE copii.
  mapfile -t old < <("${SSH[@]}" "$BACKUP_TARGET" ls -1 sesizo | grep '^sesizo-.*\.tar\.gpg$' |
    sort -r | tail -n +$((KEEP_REMOTE + 1)))
  for f in "${old[@]}"; do "${SSH[@]}" "$BACKUP_TARGET" rm "sesizo/$f"; done
  date -u +%Y-%m-%dT%H:%M:%SZ >"$LOCAL_DIR/last-remote-ok"
fi
date -u +%Y-%m-%dT%H:%M:%SZ >"$LOCAL_DIR/last-ok"
echo "Gata."
