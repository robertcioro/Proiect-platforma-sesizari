#!/usr/bin/env bash
# Proba de restaurare (lunar, automat): ia cea mai nouă copie, o decriptează și o pune într-o bază
# de date TEMPORARĂ, separată de cea reală. Verifică apoi că datele sunt întregi (sesizări,
# utilizatori, lanțul jurnalului fiecărei instituții). Baza reală NU este atinsă.
#   bash restore-test.sh [fișier.tar.gpg]
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"
ENV_FILE="${SESIZO_ENV_FILE:-.env}"
# shellcheck disable=SC1090
set -a && . "./$ENV_FILE" && set +a

FILE="${1:-$(ls -1t "$DIR"/backups/sesizo-*.tar.gpg 2>/dev/null | head -1)}"
[[ -f "$FILE" ]] || { echo "Nu există nicio copie de verificat." >&2; exit 1; }
echo "Verific: $FILE"

WORK="$(mktemp -d)"
NAME="sesizo-restore-test-$$"
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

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

gpg_run --batch --quiet --pinentry-mode loopback --decrypt <"$FILE" | tar -C "$WORK" -xf -
[[ -s "$WORK/db.dump" && -s "$WORK/uploads.tar" ]] || { echo "Copie incompletă." >&2; exit 1; }

# Bază temporară, fără rețea, cu o parolă aleatoare (dispare la final).
docker run -d --name "$NAME" --network none \
  -e POSTGRES_USER=sesizo_owner -e POSTGRES_PASSWORD="$(openssl rand -hex 16)" -e POSTGRES_DB=sesizo \
  "${SESIZO_REGISTRY:-sesizo}/db:${SESIZO_VERSION:-local}" >/dev/null
# Așteptăm finalul pregătirii (baza pornește o dată provizoriu, apoi definitiv).
for _ in $(seq 1 120); do
  if docker logs "$NAME" 2>&1 | grep -q 'init process complete' &&
    docker exec "$NAME" pg_isready -U sesizo_owner -d sesizo >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
docker exec "$NAME" psql -q -U sesizo_owner -d sesizo -c "CREATE ROLE sesizo_app NOLOGIN" >/dev/null
docker exec -i "$NAME" pg_restore -U sesizo_owner -d sesizo --no-owner --exit-on-error <"$WORK/db.dump"

q() { docker exec "$NAME" psql -U sesizo_owner -d sesizo -tAc "$1"; }
REPORTS=$(q "select count(*) from reports")
USERS=$(q "select count(*) from users")
INSTITUTIONS=$(q "select count(*) from institutions")
BROKEN=0
for id in $(q "select id from institutions"); do
  # Verificarea cere contextul instituției (ca în aplicație); -q: fără mesajele BEGIN/COMMIT.
  b=$(docker exec "$NAME" psql -q -U sesizo_owner -d sesizo -tA -c "begin; select set_config('app.institution_id', '$id', true); select 'rezultat:' || coalesce(broken_id::text, '') from audit_verify_chain(); commit;" | sed -n 's/^rezultat://p')
  [[ -n "$b" ]] && { echo "Lanț rupt la instituția $id (rândul $b)"; BROKEN=$((BROKEN + 1)); }
done
PHOTOS=$(tar -tf "$WORK/uploads.tar" | grep -vc '/$' || true)

echo "Instituții: $INSTITUTIONS · Utilizatori: $USERS · Sesizări: $REPORTS · Fișiere: $PHOTOS"
if [[ "$BROKEN" -gt 0 || "$INSTITUTIONS" -lt 1 ]]; then
  echo "✗ Proba de restaurare a EȘUAT." >&2
  exit 1
fi
date -u +%Y-%m-%dT%H:%M:%SZ >"$DIR/backups/last-restore-test-ok"
echo "✓ Copia se poate restaura, iar datele sunt întregi."
