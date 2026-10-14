# apps/api

Backend-ul (NestJS 12): toată logica și permisiunile. Accesul la baza de date se face prin `@sesizo/db`.

- `pnpm api:dev` (de la rădăcină) – pornește API-ul pe http://127.0.0.1:3001
- `pnpm demo:login` – probă interactivă de login cu 2FA
- `pnpm --filter @sesizo/api test` – testele API-ului (cer baza de date pornită: `pnpm db:up`)
