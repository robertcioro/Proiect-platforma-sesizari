#!/usr/bin/env bash
# Trimite un email de alertă către ALERT_EMAIL, prin serviciul de email al platformei (SMTP din .env).
#   bash notify.sh "Subiect" "Text"
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE="${SESIZO_ENV_FILE:-.env}"
# shellcheck disable=SC1090
set -a && . "$DIR/$ENV_FILE" && set +a
SUBJECT="[${SESIZO_ROLE:-server}] $1"
BODY="${2:-}"
: "${ALERT_EMAIL:?Lipsește ALERT_EMAIL în .env}"
MSG="$(mktemp)"
trap 'rm -f "$MSG"' EXIT
{
  printf 'From: %s\r\nTo: %s\r\nSubject: =?UTF-8?B?%s?=\r\n' \
    "$MAIL_FROM_ADDRESS" "$ALERT_EMAIL" "$(printf '%s' "$SUBJECT" | base64 | tr -d '\n')"
  printf 'MIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n'
  printf '%s\r\n\r\nServer: %s · %s\r\n' "$BODY" "$(hostname)" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
} >"$MSG"
curl -sS --ssl-reqd --url "smtp://${SMTP_HOST}:${SMTP_PORT:-587}" \
  --user "${SMTP_USER}:${SMTP_PASSWORD}" \
  --mail-from "$MAIL_FROM_ADDRESS" --mail-rcpt "$ALERT_EMAIL" --upload-file "$MSG"
