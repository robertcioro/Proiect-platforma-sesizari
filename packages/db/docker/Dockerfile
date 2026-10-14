# PostgreSQL 17 + PostGIS 3, pornind de la imaginea oficială postgres
# (imaginea postgis/postgis nu are variantă pentru procesoarele Apple / ARM).
FROM postgres:17-bookworm

RUN apt-get update \
  && apt-get install -y --no-install-recommends postgresql-17-postgis-3 \
  && rm -rf /var/lib/apt/lists/*
