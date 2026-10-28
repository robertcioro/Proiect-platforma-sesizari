#!/bin/bash
# Rulează o singură dată, la prima pornire a bazei (volum gol): rolul aplicației, fără privilegii
# speciale și supus securității pe rânduri (RLS). Tabelele le creează apoi migrațiile.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_password="$APP_DB_PASSWORD" <<-'EOSQL'
  CREATE ROLE sesizo_app LOGIN PASSWORD :'app_password'
    NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
EOSQL
