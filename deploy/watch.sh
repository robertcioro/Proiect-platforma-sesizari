#!/usr/bin/env bash
# Supravegherea serverului (la fiecare 5 minute). Trimite email doar când starea se SCHIMBĂ
# (ceva s-a stricat sau și-a revenit), nu la fiecare verificare.
set -uo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE="${SESIZO_ENV_FILE:-.env}"
# shellcheck disable=SC1090
set -a && . "$DIR/$ENV_FILE" && set +a
STATE="$DIR/backups/watch-state"
problems=()

# 1. Platforma răspunde din internet, cu baza de date (prin Caddy, ca un vizitator).
code=$(curl -s -o /dev/null -w '%{http_code}' -m 15 "https://${PUBLIC_DOMAIN}/api/health/ready" || echo 000)
[[ "$code" == 200 ]] || problems+=("Portalul nu răspunde corect (cod $code).")
code=$(curl -s -o /dev/null -w '%{http_code}' -m 15 "https://${STAFF_DOMAIN}/login" || echo 000)
[[ "$code" == 200 ]] || problems+=("Panoul personalului nu răspunde corect (cod $code).")
code=$(curl -s -o /dev/null -w '%{http_code}' -m 15 "https://${SITE_DOMAIN}/" || echo 000)
[[ "$code" == 200 ]] || problems+=("Site-ul de prezentare nu răspunde corect (cod $code).")

# 2. Copia de siguranță din ultimele 26 de ore, trimisă în altă locație.
last="$DIR/backups/last-remote-ok"
if [[ ! -f "$last" ]] || [[ $(($(date +%s) - $(date -r "$last" +%s))) -gt 93600 ]]; then
  problems+=("Nu există o copie de siguranță trimisă în ultimele 26 de ore.")
fi

# 3. Spațiu pe disc.
used=$(df --output=pcent / | tail -1 | tr -dc '0-9')
[[ "$used" -lt 85 ]] || problems+=("Discul e plin în proporție de ${used}%.")

# 4. Certificatul HTTPS expiră în mai mult de 14 zile (se reînnoiește singur de obicei).
exp=$(echo | openssl s_client -connect "${PUBLIC_DOMAIN}:443" -servername "$PUBLIC_DOMAIN" 2>/dev/null |
  openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
if [[ -n "$exp" ]] && [[ $(($(date -d "$exp" +%s) - $(date +%s))) -lt 1209600 ]]; then
  problems+=("Certificatul HTTPS expiră pe $exp.")
fi

now=$([[ ${#problems[@]} -eq 0 ]] && echo ok || echo problem)
before=$(cat "$STATE" 2>/dev/null || echo ok)
echo "$now" >"$STATE"
if [[ "$now" != "$before" ]]; then
  if [[ "$now" == problem ]]; then
    bash "$DIR/notify.sh" "Problemă pe platformă" "$(printf '%s\n' "${problems[@]}")"
  else
    bash "$DIR/notify.sh" "Platforma și-a revenit" "Toate verificările trec din nou."
  fi
fi
[[ "$now" == ok ]]
