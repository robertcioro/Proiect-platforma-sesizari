#!/bin/bash
# Rulează o singură dată, la prima pornire a containerului (volum gol).
# Creează rolul aplicației (fără privilegii speciale) și baza de date pentru teste.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_password="$APP_DB_PASSWORD" <<-'EOSQL'
  CREATE ROLE sesizo_app LOGIN PASSWORD :'app_password'
    NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  CREATE DATABASE sesizo_test;
EOSQL
