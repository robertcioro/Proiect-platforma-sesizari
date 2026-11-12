# PostgreSQL 17 + PostGIS 3, pornind de la imaginea oficială postgres
# (imaginea postgis/postgis nu are variantă pentru procesoarele Apple / ARM).
FROM postgres:17-bookworm

# PostgreSQL și PostGIS se instalează împreună, din același depozit: imaginea de bază poate rămâne
# în urmă cu o versiune minoră, iar un PostGIS construit pentru versiunea nouă nu mai pornește
# („undefined symbol”). Actualizarea minoră (ex. 17.11 → 17.12) e compatibilă cu datele existente.
RUN apt-get update \
  && apt-get install -y --no-install-recommends postgresql-17 postgresql-17-postgis-3 \
  && rm -rf /var/lib/apt/lists/*
