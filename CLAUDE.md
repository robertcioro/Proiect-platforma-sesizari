# Sesizo (nume de lucru) – reguli pentru Claude Code

Platformă multi-tenant de sesizări cetățenești pentru instituții publice din România.
Documentul complet de predare: `docs/BRIEF.md`. Planul cu bife: `docs/plan.md`.

## Reguli

1. Felii verticale. Înainte de fiecare pas sau parte: plan scurt, apoi aștepți confirmarea. Te oprești după fiecare parte pentru verificare.
2. Commit-uri mici, unul per funcție, mesaje clare.
3. Teste pentru fiecare funcție, mai ales: izolarea între tenanți, permisiunile pe roluri, tranzițiile de status.
4. Nicio comandă destructivă (ștergere fișiere, reset git, drop de tabele/volume) fără aprobare explicită.
5. Nu atingi producția, nu ceri chei sau parole reale. Doar mediu local și date fictive. Secretele stau în `.env` (neurmărit), cu `.env.example` în git.
6. Fără date reale ale cetățenilor în dezvoltare.
7. În `docs/plan.md`, „gata” înseamnă testat, nu doar scris.
8. Atenție sporită la: autentificare, permisiuni, upload de fișiere, date personale, retenție, jurnal de audit.
9. Interfața publică respectă WCAG. Textele interfeței în română cu diacritice corecte (ș, ț cu virgulă), prin fișiere de traduceri.
10. Decizie nespecificată (mai ales legal, hosting, servicii externe) → întrebi, nu presupui.
11. Numele produsului și culorile NU se scriu în cod: vin din configurare (`PRODUCT_NAME`, branding pe instituție).

## Proprietarul

Nu este programator. Explică simplu ce faci și, când trebuie să facă ceva, spune exact ce să apese sau să scrie.

## Multi-tenant (obligatoriu)

- Orice tabelă de business are `institution_id`, RLS activat și FORȚAT (`FORCE ROW LEVEL SECURITY`), cu politică pe `app.institution_id`.
- Aplicația se conectează cu rolul `sesizo_app` (fără superuser, fără BYPASSRLS). Migrațiile rulează cu rolul proprietar.
- Accesul la date de tenant se face doar prin `withTenant(...)` din `packages/db` (setează contextul local tranzacției).
- Plus filtrare pe `institution_id` în API (apărare dublă).
- Testul-gardian din `packages/db/test` pică dacă o tabelă nouă cu `institution_id` nu are RLS.

## Comenzi

- `pnpm db:up` / `pnpm db:down` – pornește/oprește PostgreSQL local (OrbStack/Docker).
- `pnpm db:migrate` – aplică migrațiile. `pnpm db:seed` – date fictive.
- `pnpm test` – toate testele (rulează pe rând: pachetele folosesc aceeași bază `sesizo_test`).
- `pnpm api:dev` – compilează și pornește API-ul pe http://127.0.0.1:3001.
- `pnpm dev` – pornește tot: API (3001), portal public (3000), aplicația de personal (3002).
- `pnpm public:dev` (port 3000) / `pnpm staff:dev` (port 3002) – aplicațiile web; au nevoie de API pornit.
- `pnpm e2e` – teste în browser real (Playwright), pe porturile 4000–4002 și baza `sesizo_test`; merg și cu `pnpm dev` pornit.
- `pnpm check` – exact ce rulează CI-ul (formatare, lint, tipuri, teste, build).
- `pnpm demo:login` – probă interactivă de login cu 2FA (conturile demo, parola din `DEMO_USER_PASSWORD`).
- `pnpm user:reset-2fa -- --email ...` – resetează 2FA unui cont de personal din terminal (și proprietarul platformei; `--passkeys` șterge și cheile de securitate).

## Aplicații web (apps/public, apps/staff)

- Next.js 16 (citește `node_modules/next/dist/docs/` înainte de API-uri noi). `cookies()`/`headers()` sunt asincrone.
- Texte doar în `messages/ro.json`. Componente și culori doar din `@sesizo/ui` (variabile CSS).
- Browserul apelează `/api/*` (același domeniu); serverul Next apelează API-ul direct cu cookie-ul utilizatorului.
- Formularele trimise prin JavaScript au `method="post"`: dacă JavaScript nu se încarcă, datele (parole, emailuri) nu ajung în adresa paginii. `GET` doar pentru filtre fără date personale.

## API (apps/api)

- NestJS 12 (ESM), compilat cu SWC; importurile relative folosesc extensia `.js`.
- Implicit orice rută cere sesiune activă (după 2FA). Excepții explicite: `@Public()`, `@AllowSessionStates(...)`. Roluri: `@Roles(...)`.
- Date de tenant: `withTenant(db, auth.institutionId, ...)` + filtru explicit pe `institution_id`. Acțiunile personalului → `writeAudit(tx, ...)` în aceeași tranzacție.
