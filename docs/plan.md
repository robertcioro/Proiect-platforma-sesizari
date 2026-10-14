# Plan de lucru – Sesizo (nume de lucru)

Legendă: `[x]` = gata **și testat** · `[~]` = scris, încă netestat · `[ ]` = de făcut

## Decizii luate (14 octombrie 2026)

- Stack: monorepo pnpm + Turborepo; Next.js (public, staff); NestJS (API); PostgreSQL + PostGIS; Drizzle ORM; Vitest; GitHub Actions.
- Node 24 LTS (fixat în `.node-version` și `package.json`).
- Izolare tenanți: filtrare în API **și** Row-Level Security în PostgreSQL.
- Nume de lucru: „Sesizo”, configurabil (`PRODUCT_NAME`), nu se scrie în cod.
- Autentificare personal: proprie, cu biblioteci consacrate, 2FA, rate limiting pe login.
- Cetățeni la MVP: doar verificare per sesizare (cod pe email); schema pregătită pentru conturi ulterioare.
- Mediu local: OrbStack (Docker) pentru baza de date.

## Pasul 0 – Fundația

### Partea A – repository, monorepo, bază de date, izolare

- [x] Repository git, `.gitignore`, `.editorconfig`, `CLAUDE.md`, acest plan
- [x] Monorepo: pnpm workspaces, Turborepo, TypeScript 6, Prettier, ESLint (lint, typecheck, format trec)
- [x] `docker-compose.yml` cu PostgreSQL 17 + PostGIS 3 (doar local; imagine proprie, compatibilă cu Apple Silicon)
- [x] Schema de bază: `institutions`, `users`, `departments`, `categories`, `audit_log`, cu `institution_id`
- [x] RLS forțat pe toate tabelele de tenant, rol de aplicație `sesizo_app` fără privilegii speciale
- [x] Date fictive (2 instituții demo): `pnpm db:seed`
- [x] Teste automate de izolare între tenanți (citire, scriere, modificare, ștergere, scurgere de context) – 20 de teste; verificat că pică dacă se scoate RLS de pe o tabelă

**Așteaptă verificarea proprietarului înainte de Partea B.**

### Partea B – autentificare, UI, aplicații, CI

- [ ] Autentificare personal (parolă argon2, sesiuni, 2FA TOTP, rate limiting pe login)
- [ ] ⚠️ **Verificare de securitate a autentificării înainte de producție** (obligatoriu, de bifat doar după review)
- [ ] Gardă pe roluri + context de tenant setat la fiecare cerere în API
- [ ] `packages/ui`: token-uri de design (variabile CSS suprascriibile pentru branding) + componente de bază
- [ ] `apps/public` și `apps/staff`: schelet Next.js, texte în română prin fișier de traduceri
- [ ] CI (GitHub Actions sau local – vezi întrebarea deschisă despre GitHub)

## Pașii următori (din BRIEF, secțiunea 10)

- [ ] Pasul 1 – cetățeanul trimite o sesizare → operatorul o vede
- [ ] Pasul 2 – ciclul de viață, email, pagina de urmărire, istoric
- [ ] Pasul 3 – SLA, alerte, vederea executantului, poza „după”
- [ ] Pasul 4 – administrare și dashboard
- [ ] Pasul 5 – hartă publică, duplicate, rapoarte, branding, audit, super-admin

## Decizii deschise

- [ ] Cont GitHub (pentru CI în cloud) – sau CI doar local deocamdată
- [ ] Numele final al produsului (verificare domeniu .ro/.com, OSIM, TMview, specialist PI)
- [ ] Hosting: VPS cu Docker Compose sau cloud gestionat; regiunea (UE, de preferat România)
- [ ] Furnizori: SMS, email tranzacțional, tile-uri pentru hartă, geocodare
- [ ] Stocare fișiere S3-compatibilă: furnizor de producție și emulator local (de decis la Pasul 1)
- [ ] Instituția-pilot, persoana responsabilă, DPO-ul instituției
- [ ] Data țintă a pilotului
- [ ] Plan de preț și structura contractuală (persoană împuternicită / operator asociat)
- [ ] Exportul celor 3 ecrane de design în `docs/design/`

## Note tehnice

- Login-ul personalului (Partea B) trebuie să găsească utilizatorul înainte de a ști instituția: se va rezolva prin instituția din adresă (subdomeniu/slug) sau printr-o funcție SQL dedicată, cu acces minim. De decis la Partea B.
- Emailul personalului e unic la nivel de platformă (nu doar per instituție), ca login-ul să fie neambiguu. Efect secundar mic: la crearea unui cont se poate afla că emailul există deja în altă instituție. De reevaluat la Partea B.
- Rolul proprietar local (`sesizo_owner`) e superuser doar în dezvoltare. În producție: proprietar fără superuser, separat de rolul aplicației.
- Conturile de cetățean (ulterior) vor sta într-o tabelă separată `citizens`, globală, iar sesizările vor avea `citizen_id` opțional plus date de contact verificate.
