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
- Portalul public: un singur domeniu pentru toate instituțiile (ex. `sesizo.ro`). Cetățeanul își alege primăria dintr-o listă cu căutare → `sesizo.ro/<slug-primărie>` → sesizare. Platforma ține minte ultima primărie aleasă. Ulterior: propunere automată după locație; adresă proprie a instituției ca alias, la cerere.

## Pasul 0 – Fundația

### Partea A – repository, monorepo, bază de date, izolare

- [x] Repository git, `.gitignore`, `.editorconfig`, `CLAUDE.md`, acest plan
- [x] Monorepo: pnpm workspaces, Turborepo, TypeScript 6, Prettier, ESLint (lint, typecheck, format trec)
- [x] `docker-compose.yml` cu PostgreSQL 17 + PostGIS 3 (doar local; imagine proprie, compatibilă cu Apple Silicon)
- [x] Schema de bază: `institutions`, `users`, `departments`, `categories`, `audit_log`, cu `institution_id`
- [x] RLS forțat pe toate tabelele de tenant, rol de aplicație `sesizo_app` fără privilegii speciale
- [x] Date fictive (2 instituții demo): `pnpm db:seed`
- [x] Teste automate de izolare între tenanți (citire, scriere, modificare, ștergere, scurgere de context) – 20 de teste; verificat că pică dacă se scoate RLS de pe o tabelă

### Partea B1 – autentificare personal și API

- [x] `apps/api` (NestJS 12, ESM, compilat cu SWC): pornire, `/health`, configurare validată (`.env`)
- [x] Login email + parolă (argon2id, parametri OWASP), mesaj identic pentru orice eșec, timp constant pentru emailuri inexistente
- [x] Sesiuni în baza de date: token aleator în cookie HttpOnly + SameSite=Strict, în bază doar hash-ul; expirare (12 h), deconectare după inactivitate (2 h), logout
- [x] 2FA obligatoriu (TOTP, compatibil Google/Microsoft Authenticator): activare cu cod QR, secret criptat AES-256-GCM, cod nefolosibil a doua oară, token nou după 2FA
- [x] Blocare temporară a contului (15 min) după 5 încercări greșite (parolă sau cod 2FA)
- [x] Rate limiting pe rutele de autentificare (implicit 10 cereri/minut per IP)
- [x] Gardă globală: totul cere sesiune activă, excepțiile sunt explicite; gardă pe roluri (`@Roles`)
- [x] Context de instituție la fiecare cerere (RLS) + filtru explicit pe `institution_id`
- [x] Jurnal de audit: login reușit/eșuat/blocat, 2FA activat/eșuat, logout, creare departament
- [x] Teste: 28 pentru API (login, 2FA, blocare, rate limiting, sesiuni, roluri, izolare); verificat că pică la defecte introduse intenționat
- [x] Probă manuală: `pnpm demo:login`
- [ ] ⚠️ **Verificare de securitate a autentificării înainte de producție** (obligatoriu; de bifat doar după un review de securitate). De verificat în special:
  - ✓ protecția CSRF: cookie SameSite=Strict + verificarea originii la orice modificare făcută cu sesiune (Pasul 6C; adrese în PUBLIC_BASE_URL / STAFF_BASE_URL / TRUSTED_ORIGINS)
  - ✓ CORS: nu e nevoie — browserul vorbește doar cu aplicația web, care trimite /api/* mai departe (același domeniu); API-ul nu trimite antete CORS, deci alte site-uri nu pot citi răspunsurile
  - ✓ `trust proxy` corect în spatele reverse proxy-ului (altfel rate limiting-ul vede IP-ul proxy-ului): TRUST_PROXY=private pe server (doar adresele interne, în spatele Caddy); valoarea `true` e refuzată
  - rate limiting în memorie → stocare comună (Redis) dacă rulează mai multe instanțe
  - rotirea cheii `TOTP_ENCRYPTION_KEY` și unde se păstrează în producție (din ea derivă și cheile pentru linkurile de urmărire, codurile de email și ALTCHA; rotirea invalidează linkurile de urmărire vechi)
  - protecția anti-spam ALTCHA ține provocările folosite în memorie: cu mai multe servere, stocare comună (Redis)
  - ✓ recuperarea contului când un funcționar pierde telefonul: resetare 2FA de către admin (Pasul 4A)
  - ✓ coduri de recuperare 2FA (17 nov.): 10 coduri de unică folosință la activarea 2FA (arătate o dată, cu „Descarcă” și „Tipărește”, „Continuă” abia după „Am salvat”); la intrare, „Nu am telefonul la mine” (codul merge o singură dată, greșelile contează la blocare, email „Ai intrat cu un cod de recuperare”, jurnal); „Contul meu” → câte au rămas și coduri noi (cu reconfirmarea identității; avertizare la 2 sau mai puține); în bază doar amprenta (HMAC cu cheie a serverului), tabelă cu RLS forțat; șterse la resetarea 2FA (admin sau terminal); proprietarul platformei cu cheie de securitate intră doar cu cheia. Teste: 1 bază de date, 6 API, pași noi în browser
  - ✓ politica de parole: min. 12 caractere + lista celor 10.000 cele mai comune (Pasul 4A); de reevaluat: verificare față de parole compromise (ex. Have I Been Pwned, k-anonimitate)
  - ✓ schimbarea propriei parole și „am uitat parola” (Pasul 6A)
  - autentificarea super-admin-ului: implementată la 5D (instituția internă „Platformă”, aceeași autentificare); de revizuit: IP-uri permise / cheie hardware pentru super-admin, numărul de super-admini
  - funcțiile platformei (`platform_*`) și modul suport (cookie `psid`, sesiuni de suport, contul de suport): de revizuit în review-ul de securitate
  - ✓ antete de securitate pe portal și panou (Pasul 6C): CSP cu nonce la fiecare cerere (doar scripturile aplicației rulează), fără încărcare în alte site-uri, nosniff, Referrer-Policy, Permissions-Policy; API cu helmet
  - ✓ bibliotecile de producție verificate automat în CI (`pnpm audit --prod`); acțiunile GitHub fixate pe commit
  - acceptată de proprietar (17 nov.): GHSA-fc5q-39xc-vjpf în picomatch (prin next-intl → @parcel/watcher, unealtă nefolosită), fără versiune reparată încă; excepția din `pnpm-workspace.yaml` (auditConfig) se scoate când apare corectura
  - unealta de dezvoltare drizzle-kit aduce o versiune veche de esbuild (problemă moderată, doar la dezvoltare, nu ajunge pe server): de urmărit la actualizarea drizzle-kit

### Partea B2 – UI, aplicații, CI

- [x] `packages/ui`: token-uri de design din brief (variabile CSS, suprascriibile pentru branding), Button, TextField, Card, Alert, StatusBadge; font Figtree servit local
- [x] Teste UI: axe (accesibilitate) + contrast WCAG AA pentru toate perechile de culori (26 de teste)
- [x] `apps/staff`: login complet (parolă → cod QR → cod 2FA), pagina principală protejată, logout; 8 teste pentru ecranul de login
- [x] `apps/public`: schelet PWA (pagină de start, manifest), zoom permis, „Sari la conținut”
- [x] Texte în română din `messages/ro.json` (next-intl); test automat: fără texte goale, ș/ț cu virgulă
- [x] Numele produsului citit din `PRODUCT_NAME` la fiecare cerere (nu la compilare)
- [x] În loc de CORS: `/api/*` trimis către API pe același domeniu (cookie SameSite=Strict); în producție, la fel prin reverse proxy
- [x] Verificare axe pe paginile reale (`/` public și `/login` staff): 0 probleme
- [x] CI cu GitHub Actions (`.github/workflows/ci.yml`): prima rulare pe GitHub reușită (14 octombrie 2026); repository privat `robertcioro/Proiect-platforma-sesizari`

## Pașii următori (din BRIEF, secțiunea 10)

- Pasul 1 – cetățeanul trimite o sesizare → operatorul o vede
  - Decizii (14 oct.): poze pe disc local până la alegerea stocării S3 din UE; hartă OSM publică doar în dezvoltare; email opțional neverificat (verificare + anti-spam la Pasul 2, obligatorii înainte de pilot)
  - **1A – server și alegerea primăriei**
    - [x] Baza de date: `reports` (PostGIS, SRID 4326), `attachments`, `report_status_history`, RLS forțat, fără drept de ștergere pentru aplicație
    - [x] Lista publică de primării și pagina primăriei (funcții publice înguste, doar primăriile listate)
    - [x] Trimiterea sesizării: poză verificată după conținut, fără metadate (GPS, telefon), max. 2048px; locație doar în România; termen din SLA; istoric; limită pe oră per IP
    - [x] Lista și detaliul sesizărilor pentru operator/admin, poza doar pentru instituția proprie
    - [x] Portal: alegerea primăriei (căutare fără diacritice, ține minte ultima alegere), pagina primăriei cu categoriile, 404 în română
    - [x] Teste: 35 bază de date, 46 API, 8 portal; probă cap-coadă prin portal
  - **1B – ecrane**
    - [x] Număr de sesizare `SZ-<an>-<nr>` pe primărie (atomic, testat la trimiteri simultane), adresă/reper scris de cetățean
    - [x] Formularul cetățeanului după design (poză cameră/galerie, hartă cu pin, GPS, categorii, detalii, email opțional), confirmare cu număr
    - [x] Poza curățată de metadate deja în browser (și din nou pe server); HEIC → JPEG
    - [x] Panoul operatorului după design: meniu lateral, cifre (noi azi, de validat, în lucru, termen depășit), filtre, căutare, tabel, detaliu cu poză, hartă și contact
    - [x] Teste end-to-end în browser (Playwright + axe, inclusiv contrast): portal pe telefon, 404, tastatură, login personal cu 2FA (`pnpm e2e`, rulează și în CI)
    - [x] Probă reală pe iPhone (14 oct., tunel temporar Cloudflare, oprit după probă): cameră, GPS, poză, trimitere, sesizarea vizibilă în panoul operatorului
    - [x] Teste end-to-end: formular (GPS, poză, tastatură, erori), drumul complet cetățean → operator, izolare între primării (10 teste în browser)
- Pasul 2 – ciclul de viață, email, pagina de urmărire, istoric
  - **2A – lucrul operatorului**
    - [x] Tranziții de status permise (în `@sesizo/shared`), refuz pentru pași săriți
    - [x] Validează și alocă (departament sugerat din categorie, responsabil, titlu), în lucru, rezolvată, închisă, redeschisă
    - [x] Respinge / redirecționează cu motiv obligatoriu, vizibil cetățeanului; răspunsuri-șablon
    - [x] Protecție la modificări simultane (statusul așteptat + blocarea sesizării), testat cu doi operatori
    - [x] Istoric (cine, când, notă internă, mesaj public) și jurnal de audit; filtrul „Alocate mie”
    - [x] Teste: 64 API, 19 aplicație de personal, ciclul complet în browser
  - **2B – legătura cu cetățeanul**
    - Decizii (14 oct.): **email obligatoriu, confirmat cu cod** (OG 27/2002: petițiile fără date de contact nu primesc răspuns); **anti-spam fără terți** (ALTCHA găzduit de noi + limite pe IP și pe email)
    - [x] Confirmarea emailului în formular: cod de 6 cifre (15 min, max. 5 încercări), retrimitere, schimbarea emailului
    - [x] Anti-spam invizibil (ALTCHA, ~1 s în fundal) + limite zilnice pe email (coduri, sesizări) și pe oră pe IP
    - [x] Pagina de urmărire după design: pașii în cuvinte simple, mesajul primăriei, termenul legal (30 de zile)
    - [x] Link de urmărire semnat (HMAC), „Am deja un cod” (retrimitere pe email, răspuns identic)
    - [x] Emailuri: cod, confirmare cu link, schimbări de status cu mesajul primăriei (nu și la realocări interne)
    - [x] Fiecare email înregistrat (trimis/eșuat); eroarea la email nu blochează operatorul; Mailpit local și în CI
    - [x] Teste: 79 API, 18 formular, fluxul complet în browser (cod citit din Mailpit, urmărire, emailuri de status)
    - [x] Retrimiterea automată a emailurilor eșuate – făcută la Pasul 3A
- Pasul 3 – termene și teren
  - Decizii (14 oct.): alerte cu o zi înainte (departament + responsabil; adminii dacă e nealocată) și la depășire (+ adminii); rezumat zilnic la ora 8 către admini; executanții legați de un departament, cu listele „Ale mele” și „Ale echipei”
  - **3A – termene și alerte**
    - [x] Sarcini automate în server, la 5 minute, cu lacăt PostgreSQL (o singură rulare la mai multe servere)
    - [x] Alerte de termen (o zi înainte, la depășire), fiecare o singură dată pe termen; nouă alertă dacă termenul se schimbă
    - [x] Rezumat zilnic al depășirilor către admini (o dată pe zi, ora României)
    - [x] Retrimiterea automată a emailurilor eșuate (5, 15, 60, 240 min); conținutul se șterge după trimitere
    - [x] „Timp mediu de rezolvare” în panou (ultimele 90 de zile)
    - [x] Teste: 90 API (inclusiv rulări simultane, ora de vară); verificat că pică fără protecția la alerte duble
  - **3B – echipele din teren**
    - [x] Executanți legați de departamente; „Ale mele” / „Ale echipei” pe telefon, „Navighează” (Google/Apple Maps)
    - [x] „Preiau eu” (protejat la preluări simultane), „Încep lucrul”, poze înainte/după, notițe, „Gata” (cere poza „după”)
    - [x] Executantul nu vede datele de contact ale cetățeanului și nu are acces la panoul operatorului
    - [x] Cetățeanul vede poza „după” și răspunde: mulțumit → închisă; nemulțumit → redeschisă + email echipei
    - [x] Operatorul vede pozele echipei, notițele și părerea cetățeanului
    - [x] Teste: 99 API, drumul complet din teren în browser (telefon), cu emailurile din Mailpit
    - [x] Alocarea executanților în departamente din interfață – făcută la Pasul 4A
- [x] Pasul 4 – administrare și dashboard
  - Decizii (15 oct.): conturi noi prin invitație pe email (7 zile), persoana își alege parola; regula de parole: min. 12 caractere, fără parole comune
  - **4A – administrare**
    - [x] Utilizatori: creare prin invitație, rol, echipă, dezactivare (sesiunile se închid), resetare 2FA (cu email), deblocare, retrimitere invitație; adminul nu își poate scoate singur drepturile
    - [x] Regula de parole (NIST 800-63B): min. 12 caractere, fără cele 10.000 cele mai comune, fără nume/email/numele platformei, fără repetiții
    - [x] Departamente (email pentru alerte), categorii (termen max. 30 de zile, departament implicit, ordine, activare), răspunsuri-șablon
    - [x] Jurnal de audit cu filtre (acțiune, perioadă – zilele României)
    - [x] Teste: 119 API, administrarea completă în browser (invitație din Mailpit, parolă slabă refuzată, resetare 2FA)
  - **4B – dashboard**
    - [x] Pagina „Rapoarte” (doar admin): perioadă (7/30/90 zile, anul, sau aleasă; max. 366 zile, zilele României), cifre (primite, rezolvate, la termen, timp mediu, deschise, depășite, respinse/redirecționate, părerea cetățenilor)
    - [x] Grafic „Primite și rezolvate pe zile” (2 linii, legendă, etichete la capăt, cifrele zilei la mouse/atingere/săgeți, variantă tabel); tabele pe categorii și departamente cu bare
    - [x] Harta zonelor problematice: pătrate de ~200 m, nuanțe de albastru (verificate pentru daltonism și contrast), tabel cu primele 10 zone
    - [x] Export CSV pentru Excel („;”, UTF-8 cu BOM), fără emailul cetățeanului, protejat la „formule” (CSV injection), notat în jurnalul de audit
    - [x] Teste: 10 API (inclusiv ora României la miezul nopții, izolarea pe primării), 2 în browser (cu axe)
    - De reevaluat la volume mari: calculele se fac la fiecare deschidere (OK pentru mii de sesizări; la sute de mii → cifre precalculate)
- [x] Pasul 5 – hartă publică, duplicate, rapoarte, branding, audit, super-admin (rămân de mai jos: geocodarea și câteva detalii din design)
  - Decizii (15 oct.): pe harta publică fără poze și fără textul cetățeanului (doar categorie, status, loc, dată, titlul pus de operator); susținerea unei sesizări cu email verificat (cod de 6 cifre), o dată per email; ordinea 5A → 5B → 5C → 5D; geocodarea amânată până la alegerea hostingului (serviciu extern)
  - **5A – sesizări duplicate**
    - [x] 5A1 – cetățeanul: în formular apar sesizările deschise din aceeași categorie, la max. 50 m, din ultimele 60 de zile (fără poză, text sau adresa autorului; distanța rotunjită la 5 m)
    - [x] 5A1 – „E aceeași problemă – o susțin”: email confirmat cu cod → susținător (o dată per email); autorul care „susține” propria sesizare primește linkul lui
    - [x] 5A1 – link de urmărire separat pentru susținători (semnătură diferită): doar citire, fără poza/adresa autorului, nu poate confirma sau redeschide; susținătorii primesc emailurile de schimbare a statusului
    - [x] 5A1 – personalul vede doar numărul susținătorilor (listă și detaliu), nu emailurile; textul pentru cetățean avertizează că îl văd și susținătorii
    - [x] 5A1 – teste: 10 API (izolare pe primării, unicitate, drepturile linkului), 1 în browser pe telefon (cu axe)
    - [x] 5A2 – „Posibil duplicat” în detaliu: sesizări deschise, aceeași categorie, max. 100 m, ±60 de zile (sistemul sugerează, operatorul decide)
    - [x] 5A2 – „Îmbină – păstrează SZ-…” (confirmare la al doilea click): duplicatul se închide și trimite la cea păstrată; autorul și susținătorii lui devin susținători ai ei (fără autorul ei); email „a fost unită cu”; pagina de urmărire arată legătura; jurnal de audit
    - [x] 5A2 – teste: 4 API (refuzuri: status schimbat, deja îmbinată, închisă, altă primărie, executant), 1 în browser (operator + cetățean, cu axe)
    - [x] Când autorul apasă „Mă afectează și pe mine” la propria sesizare: după clicul din email, pagina spune clar „Aceasta este chiar sesizarea ta” (nu se numără ca susținere), cu linkul de urmărire; cererea arată la fel pentru oricine, deci nu dezvăluie cine e autorul (17 nov.; 1 API, 1 în browser)
  - **5B – harta publică și pagina primăriei**
    - Decizie (16 oct.): sesizarea apare pe harta publică automat când operatorul o validează; operatorul o poate ascunde (5B2)
    - [x] 5B1 – publicare: `is_public` devine adevărat la prima validare (sau „validează și alocă”), fals la respingere, redirecționare, îmbinare; migrare pentru sesizările existente
    - [x] 5B1 – pagina „Harta sesizărilor”: filtre (tip, stare, perioadă 30/90/365 zile; formular GET), puncte cu culoare + formă (cerc = în lucru, bifă = rezolvată), legendă, listă alternativă; doar titlu operator, categorie, stare, dată, loc rotunjit (~10 m)
    - [x] 5B1 – „Mă afectează și pe mine” (de pe hartă): email + cod → susținere; doar pentru sesizări publice, încă deschise
    - [x] 5B1 – teste: 6 API (publicare/retragere, filtre, izolare pe primării, fără date personale), 1 în browser pe telefon (cu axe și fără erori în consolă)
    - [x] 5B2 – pagina primăriei: „Luna aceasta” (primite, rezolvate, timp mediu pe 90 de zile) și „Rezolvate recent” (ultimele 5 publice), link spre hartă
    - [x] 5B2 – „Ascunde de pe harta publică” / „Arată pe harta publică” în detaliul sesizării (doar pentru sesizări validate); acțiunile ulterioare nu o republică; jurnal de audit
    - [x] 5B2 – teste: 3 API (ascundere, refuzuri, cifre doar publice și doar pe primărie), 2 în browser (pagina primăriei pe telefon, operatorul ascunde/arată)
    - De reevaluat: la multe puncte (peste ~1000), grupare pe hartă (clustering)
  - **5C – branding pe instituție**
    - [x] 5C1 – Setări → „Aspect”: culoarea principală (paletă sau cod), contrast verificat pe loc și pe server (min. 4,5:1 față de alb și fundalul paginii), previzualizare, „Revino la culorile implicite”; nuanța pentru hover calculată automat; jurnal de audit
    - [x] 5C1 – culoarea se aplică pe portal (toate paginile primăriei, inclusiv urmărirea), în panou și pe butonul din emailuri; portalul primește doar culorile (fără detalii interne)
    - [x] 5C1 – teste: 4 unitare (contrast WCAG), 4 API (doar admin, izolare, refuzuri, email), 1 în browser (cu axe)
    - [x] 5C2 – stema: PNG/JPEG/WebP max. 1 MB, verificată după conținut, re-codată PNG max. 256 px fără metadate; fără SVG (risc de cod în browser); fișier nou la fiecare încărcare, adresă publică cu versiune (cache lung); ștergere; jurnal de audit
    - [x] 5C2 – stema apare pe pagina primăriei (cu text alternativ) și în panou (meniul lateral)
    - [x] 5C2 – teste: 3 API (micșorare, fără metadate, refuz SVG valid/GIF/non-imagine/peste 1 MB, doar admin, izolare), 1 în browser (cu axe)
    - De făcut la stocarea de producție: ștergerea fișierelor vechi de stemă (acum rămân pe disc, nefolosite)
  - **5D – super-admin (proprietarul platformei)**
    - Decizii (19 oct.): secțiune în panou, la /platforma; acces complet ca admin pentru suport (cu motiv, limitat în timp, vizibil în jurnalul primăriei); suspendarea instituțiilor inclusă
    - ⚖️ De prevăzut în contractele cu primăriile (persoană împuternicită, GDPR): accesul platformei pentru suport, cu jurnal
    - [x] 5D1 – super_admin stă în instituția internă „Platformă” (nelistată), cu aceeași autentificare (parolă + 2FA, blocare, invitație); regulă în bază: rolul super_admin doar acolo, nimeni altcineva acolo
    - [x] 5D1 – primul cont doar din terminal: `pnpm platform:super-admin -- --email … --name "…"` (afișează linkul de invitație); fără pagină de creare
    - [x] 5D1 – izolare: super_admin nu are acces la rutele personalului (403) și ajunge la /platforma; adminii nu pot da rolul super_admin
    - [x] 5D1 – teste: 1 în bază (regula rolului), 5 API
    - [x] 5D2 – funcții în bază `platform_list_institutions` / `platform_create_institution`: merg doar din contextul „Platformă” (verificat în funcție), adăugate în testul-gardian
    - [x] 5D2 – /platforma: lista instituțiilor (personal, admini, sesizări luna aceasta, ultima activitate), „Adaugă o instituție” (nume, adresă din nume, centrul hărții ales pe hartă, primul admin) — totul într-o tranzacție (instituție + categorii + șabloane + admin), apoi invitația; „Invită un admin” pentru o instituție existentă; jurnal la platformă și la instituție
    - [x] 5D2 – teste: 2 în bază, 5 API (atomicitate la email/adresă duplicate, validări, acces doar super_admin), 1 în browser (cu axe)
    - [x] 5D3 – suspendare/reactivare (`platform_set_suspended`, doar din contextul „Platformă”; „Platformă” nu se poate suspenda): instituția dispare din portal, sesiunile deschise se închid, autentificarea și invitațiile sunt refuzate, lucrările automate o sar; datele rămân, iar cetățenii își văd în continuare sesizările; jurnal la platformă și la instituție
    - [x] 5D3 – rândurile inactive/suspendate: fundal gri în loc de transparență (contrast prins de axe)
    - [x] 5D3 – teste: 2 API, în browser (suspendare + reactivare, cu axe)
    - [x] 5D4 – modul suport: „Intră ca suport” cu motiv obligatoriu → sesiune de admin în instituție, max. 60 de minute (durată fixă), prin contul de suport al instituției (admin fără parolă, regulă în bază; nu primește emailuri, nu apare la alocare, nu poate fi modificat de admini); sesiunea de proprietar păstrată deoparte (cookie psid) și restaurată la „Ieși din modul suport”
    - [x] 5D4 – transparență: banda „Mod suport” pe toate paginile (motiv, până la ce oră); intrarea/ieșirea și toate acțiunile apar în jurnalul instituției; contul apare în lista de utilizatori, doar pentru citire; refuzat pentru instituții suspendate
    - [x] 5D4 – teste: 4 API (durată, expirare, refuzuri, protecția contului), 1 în browser (cu axe)
  - De făcut la retenție: emailurile susținătorilor sunt date personale (aceeași perioadă de păstrare ca sesizarea)

- [x] Pasul 6 – înainte de pilot
  - Decizii (19 oct.): păstrarea emailurilor cetățenilor după închidere configurabilă pe instituție (6 luni – 5 ani), implicit 2 ani (de confirmat cu juristul); ordinea 6A → 6B → 6C
  - [x] 6A – „Am uitat parola”: link pe email valabil o oră, folosibil o dată (același mecanism ca invitațiile, cu scop „reset”); răspuns identic pentru orice email (trimitere în fundal), max. 3 linkuri/oră/cont; parola nouă închide toate sesiunile; 2FA rămâne
  - [x] 6A – „Contul meu” → „Schimbă parola” (parola actuală + nouă, aceleași reguli; închide celelalte sesiuni, anulează linkurile nefolosite); email de anunț la orice schimbare; contul de suport exclus; jurnal de audit
  - [x] 6A – teste: 5 API, 2 în browser (cu axe)
  - [x] 6B – pagina publică „Date personale” (informare GDPR art. 13, link în subsolul fiecărei pagini a primăriei); DPO și perioada de păstrare setate de admin (Setări → Date personale); ⚖️ textul e un model: de verificat de jurist/DPO înainte de pilot
  - [x] 6B – ștergere automată (în lucrările periodice): emailurile cetățenilor și susținerile după perioada aleasă (6–60 luni, implicit 24) de la închidere; codurile de confirmare după 30 de zile, emailurile trimise după 90, sesiunile închise după 30
  - [x] 6B – cererile cetățenilor: căutare după email, export (fișier JSON), ștergere (email, text, adresă, poze, comentarii, susțineri; sesizarea rămâne anonimă); jurnal cu emailul mascat
  - [x] 6B – drepturi de ștergere înguste în bază (politici RESTRICTIVE: doar pozele și notițele cetățeanului)
  - [x] 6B – teste: 3 în bază, 5 API, 1 în browser (cu axe)
  - De decis cu juristul: adresele IP ale personalului din jurnalul de audit (jurnalul e doar-adăugare; acum se păstrează cât jurnalul)
  - [x] 6C – `pnpm audit --prod` în CI (bibliotecile de producție: nicio problemă cunoscută); acțiunile GitHub fixate pe commit
  - [x] 6C – CSP cu nonce (src/proxy.ts în ambele aplicații) + antete fixe (next.config); paginile generate la cerere
  - [x] 6C – apărare CSRF suplimentară: originea cererii verificată la modificările cu sesiune
  - [x] 6C – teste: 3 unitare (CSP), 1 API (originea), 1 în browser (antete, nonce diferit la fiecare cerere, nicio blocare pe paginile principale)

- [x] Revizuire internă de securitate (20 oct.): raport în `docs/securitate-revizuire-interna.md`; reparate: formularele fără JavaScript puneau date în adresă (acum POST, test cu JavaScript dezactivat), datele demo blocate în producție, antet CORP; scanare OWASP ZAP: 0 probleme grave
  - De făcut la instalare: limite de cereri pentru citirile publice în serverul din față (Caddy/Nginx)

- [x] Design „modern” (direcția B, aleasă pe 21 oct. din modele): carduri pe umbre fine fără chenare, colțuri rotunjite, butoane rotunjite, categorii cu iconițe colorate (alese după nume), card mare în culoarea primăriei pe pagina ei, meniul panoului deschis la culoare, cifre cu iconițe; contrast verificat automat (texte ≥ 4,5:1, marginea câmpurilor ≥ 3:1)
- [x] Număr de înregistrare oficial, automat (21 oct.): „Nr. 12 / 21.10.2026”, registru separat pe fiecare instituție, de la 1 în fiecare an; dat la primire (în aceeași tranzacție, fără numere duble nici la trimiteri simultane); apare în emailul de confirmare, pe pagina de confirmare și pe cea de urmărire, în fișa din panou, în exportul CSV și în exportul de date personale; adminul îl poate muta doar înainte (Setări → Registru), cu notare în jurnal. Codul de urmărire (SZ-AAAA-NNNNNN) rămâne neschimbat
- [x] „Sesizările mele” fără cont (21 oct.): cetățeanul cere pe email un link (24 de ore, criptat: emailul nu apare în adresă) cu toate sesizările trimise sau susținute la o primărie; răspuns identic pentru orice adresă, email doar dacă adresa are sesizări, cel mult 3 linkuri pe oră; lista doar pentru primăria din link; înlocuiește pe pagina primăriei butonul „Am deja un cod” (care rămâne accesibil din „Sesizările mele”)
- [x] „Trimite întâi, confirmă după” (26 oct.): sesizarea se trimite fără codul de 6 cifre; emailul primește butonul „Confirmă sesizarea” (link criptat, 72 de ore). Până la confirmare: fără număr de înregistrare și fără termen (pornesc la confirmare sau la validarea de către operator), un singur email către adresă, nu apare ca „dublură” și nu intră în cifrele publice; în panou cu eticheta „Neconfirmată” și filtrul „Ascunde neconfirmatele”. După 72 de ore fără confirmare și fără validare: respinsă automat, cu emailul, textul, adresa și poza șterse. „Mă afectează și pe mine” la fel: susținerea se numără după clic. Anti-spam: ALTCHA (pe serverul nostru, fără Cloudflare) + câmp ascuns pentru roboți + limitele existente pe IP și email. Fluxul cu cod rămâne în API (nefolosit de portal)
- [x] Funcții pornite/oprite de proprietarul platformei, pe instituție (27 oct.): Platformă → „Funcții” (echipa din teren, harta publică, susținerea, „Sesizările mele”, rapoartele, numărul de înregistrare automat, redirecționarea). Implicit toate pornite. Oprit = ascuns în panou și portal + refuzat de server (404). Echipa din teren oprită: executanții sunt scoși din aplicație și nu mai pot intra (conturile rămân). Doar platforma le schimbă (funcție privilegiată în baza de date; aplicația nu are drept de scriere pe coloană); jurnal în platformă și în instituție
- [x] Asistentul „Implementează primărie nouă” (28 oct.), pentru proprietarul platformei: 7 pași (date de bază cu hartă, culoare și stemă; tipul instituției cu categorii și departamente propuse și legate între ele: municipiu, oraș, comună, consiliu județean, companie de utilități; funcțiile; registrul; date personale; echipa, inclusiv lipire din Excel; verificare și lansare). Instituția stă „în pregătire” (invizibilă, fără invitații) până la „Lansează”; progresul se salvează și se reia din lista platformei. Lansarea: pagina devine publică și echipa primește invitațiile. Operații în contextul instituției, cu jurnal; lansarea printr-o funcție privilegiată a platformei
- [x] Tabloul de bord al platformei (28 oct.): cifre pe toată platforma (azi / luna / anul, comparație cu perioada anterioară), grafic pe luni, utilizatori înrolați pe roluri (și invitații neacceptate), harta instituțiilor, „De verificat” (fără admin, multe întârzieri, inactivitate, emailuri eșuate, implementări neterminate), tabelul instituțiilor cu scorul de sănătate (0–100, cu motivele și schimbarea față de acum o săptămână; istoric zilnic), „pulsul platformei” în timp real (SSE; doar categorie, instituție, oră, loc rotunjit), modul prezentare (ecran complet, rotire automată). Instituțiile s-au mutat la Platformă → Instituții. De făcut la producție: pulsul folosește memoria serverului (cu mai multe servere: Redis)
- [x] Căutarea rapidă a platformei, Ctrl+K / Cmd+K (28 oct.): instituții, oameni (nume sau email), sesizări (număr; fără datele cetățeanului), cu acțiuni directe: vezi, intră ca suport (formularul se deschide direct), funcții, continuă implementarea, retrimite invitația. Săgețile mută între acțiuni
- [x] Raportul de luni dimineață (28 oct.): în fiecare luni după ora 7, proprietarii platformei primesc pe email rezumatul săptămânii încheiate (sesizări primite și rezolvate cu comparație, cel mai bun, cine are nevoie de atenție cu motivul, întârzieri, implementări în pregătire) și linkul spre tablou. Text generat din cifre, fără servicii externe; o singură dată pe săptămână, chiar cu mai multe servere
- [x] Sănătatea tehnică, Platformă → Sistem (28 oct.): emailuri trimise/eșuate/în reîncercare (24 de ore), erorile serverului din ultimele 24 de ore (rute fără identificatori), ultima rulare a lucrărilor automate, poze și mărimea bazei, copia de siguranță („nu e configurată încă”). De făcut la producție: copia de siguranță reală și un serviciu de monitorizare (erorile se țin acum în memoria serverului)
- [x] „Cum stați față de alții” în Rapoartele primăriei (28 oct.): timp mediu de rezolvare, rezolvate în termen și cetățeni mulțumiți (90 de zile), comparate cu pragurile anonime ale platformei (25/50/75%, recalculate zilnic, într-o tabelă fără nume de instituții). Apare doar de la 3 primării cu date. ⚖️ De confirmat cu juristul (cifre agregate)
- [x] Raportul lunar PDF pentru primar (28 oct.), din Rapoarte → „Raport lunar (PDF)”: o pagină A4 cu stema, cifrele lunii față de luna dinainte (primite, rezolvate, în termen, timp mediu, întârziate, mulțumire), graficul pe zile, categorii și departamente; doar cifre; font Noto Sans (OFL) cu diacritice; descărcarea se notează în jurnal
- [x] Satisfacția cetățenilor (28 oct.): procent pe primărie (Rapoarte) și pe platformă (tablou, scor de sănătate, comparație, raport lunar), mulțumirea pe categorii și „Ce spun cetățenii nemulțumiți” (ultimele 5 sesizări redeschise, cu comentariul lor și link la sesizare; fără emailul cetățeanului)
- [x] Chei de securitate (passkeys, WebAuthn) (29 oct.): Contul meu → „Chei de securitate” (amprentă, Face ID, Windows Hello, cheie fizică): adăugare, listă, ștergere; la intrare, „Folosește cheia de securitate” în locul codului. Obligatorii pentru proprietarul platformei: bandă roșie până adaugă una; după aceea codul de 6 cifre nu mai e acceptat (nici la intrare, nici la reconfirmare) și ultima cheie nu se poate șterge. Cheie pierdută: `pnpm platform:reset-passkeys -- --email ...` (doar din terminal; șterge cheile, închide sesiunile, notează în jurnal). Local, cheile merg doar pe http://localhost:3002 (nu pe 127.0.0.1). Teste: 12 API, 1 în browser. De făcut: test complet cu o cheie reală pe telefon/laptop
- [x] Resetarea 2FA din terminal (12 nov.): `pnpm user:reset-2fa -- --email ...` pentru orice cont de personal, inclusiv proprietarul platformei (deasupra lui nu e niciun admin); `--passkeys` șterge și cheile de securitate (telefonul pierdut le avea pe amândouă). Închide sesiunile, notează în jurnalul instituției contului („via: terminal”). Angajații primăriilor au în continuare resetarea din Setări → Utilizatori. Teste: 3
- [x] Reconfirmarea identității pentru acțiunile periculoase (29 oct.): după 5 minute de la intrare sau de la ultima confirmare, se cere din nou codul sau cheia, într-o fereastră; acțiunea continuă singură după confirmare. Acoperă: registrul, exportul și ștergerea datelor unui cetățean, modificarea conturilor și resetarea 2FA, modul suport, crearea/lansarea/suspendarea instituțiilor, invitarea adminului, funcțiile, adăugarea/ștergerea cheilor. Jurnal „auth.reauth”. Teste: API + 1 în browser
- [x] Alerte de securitate pe email (29 oct.): intrare de pe un dispozitiv nou (cookie „did”, în bază doar amprenta; prima intrare fără alertă), cont blocat, cheie de securitate adăugată/ștearsă, modul suport (către adminii instituției, cu motivul), acțiunile importante ale platformei (către toți proprietarii). Teste: 7 API
- [x] Jurnal de audit imposibil de falsificat pe ascuns (29 oct.): lanț de amprente SHA-256 pe instituție, calculat de baza de date la finalul tranzacției; Setări → Jurnal arată „verificat, neatins” sau alerta cu data rândului stricat. Teste: modificare și ștergere directă descoperite. Limită cunoscută: ștergerea ultimelor rânduri nu se vede din lanț (de adăugat la producție: copie zilnică a ultimei amprente în afara bazei)
- [x] Verificări automate în GitHub (29 oct.): Semgrep (reguli publice + .semgrep.yml), gitleaks pe tot istoricul (0 scurgeri), ZAP pe portal și panou în CI (0 probleme grave); Dependabot și pnpm cu 7 zile de așteptare pentru versiunile noi (excepții notate în pnpm-workspace.yaml); AES-GCM cu lungimea sigiliului impusă
- [x] Limite (29 oct.): proprietarul platformei 8 ore de sesiune și 60 de minute fără activitate; interogări oprite după 15 s, tranzacții uitate după 30 s; caracterul „nul” refuzat peste tot (găsit la atac)
- [x] Fluxul vechi cu cod de 6 cifre pe email scos din portal și din server (29 oct.); tabela email_verifications rămâne doar pentru curățare
- [x] Teste de atac pe toate rutele (29 oct.): test/attack.test.ts (altă primărie, rol prea mic, fără cont, parametri/corpuri otrăvite, fișiere false, cookie-uri falsificate, X-Forwarded-For)
- [x] Test de stres local (k6, 29 oct.): `pnpm --filter @sesizo/e2e stress`; 59.160 de cereri, 0 erori de server, 0 date pierdute sau dublate (raport: `docs/raport-securitate-2026-10.md`)
- [x] Contul de cetățean (5 nov.), opțional, separat complet de conturile personalului (alt tabel, altă sesiune, cookie „csid”; datele stau în contextul „Platformă”, primăriile nu le văd):
  - [x] Cont nou cu nume, email și parolă (min. 10 caractere, aceleași reguli NIST), confirmat din linkul primit pe email (24 de ore); răspuns identic pentru adrese care au deja cont; anti-spam ALTCHA + câmp ascuns + limită pe IP
  - [x] Intrare cu parolă (blocare 15 min după 5 încercări greșite, mesaj identic) sau cu link pe email (15 min, o dată); „Am uitat parola” (o oră, închide sesiunile vechi); cel mult 3 linkuri de același fel pe oră; sesiune 30 de zile
  - [x] Sesizările din cont se confirmă pe loc (număr de înregistrare și termen, fără email de confirmare); sesizările și susținerile trimise înainte cu același email confirmat apar în cont, la toate primăriile (funcțiile `citizen_link_reports`, `citizen_history`)
  - [x] „Contul meu”: nivel și puncte (validată +10, rezolvată +20, părere +5, susținută și rezolvată +3; respinse 0), niveluri Spotter → Explorer (50) → Fixer (150) → Game changer (400) → Local hero (1.000), insigne, „Impactul tău”, istoric; punctele se calculează din pașii primăriei (nu se pot dubla); primăriile nu văd nivelul; fără clasament public
  - [x] „Distribuie pe story”: imagine 1080×1920 cu nivelul, cifrele și insignele (fără adrese, poze sau nume), făcută în browser; pe telefon se deschide meniul de distribuire
  - [x] Setări: nume, parolă, „Descarcă datele mele” (JSON), ștergerea contului cu parola (sesizările rămân la primării, fără legătura cu contul); ștergere automată: neconfirmate după 7 zile, nefolosite 2 ani (cu email de avertizare cu o lună înainte); ștergerea datelor unui cetățean de către primărie desface și legătura cu contul
  - [x] Site: „Intră în cont” în meniu → alegere „Sunt cetățean” / „Lucrez la o instituție”
  - [x] Teste: 3 în bază (izolare, legare, istoric) + 37 API (intrare, linkuri, blocare, puncte, păstrarea datelor) + 2 în browser (tot drumul contului, alegerea de pe site)
  - ⚖️ De confirmat cu juristul: cine e operatorul datelor contului (platforma, nu primăria), textul de informare, păstrarea 2 ani; politica de confidențialitate a site-ului trebuie să includă contul
- [x] Aspect nou (5–11 nov.), după modelul aprobat (https://claude.ai/artifact/WVwx6GZM5esyeLKMkxeUHE): mod întunecat după setarea dispozitivului (contrast verificat automat), încărcare cu forme care pulsează (doar în panou: în portal ar strica răspunsul „nu există” și formularele fără JavaScript), treceri line; portal: prima pagină cu „Găsește primăria de lângă mine” (locația rămâne în browser) și carduri colorate, pagina primăriei (cifre care cresc, pași, rezolvate recent pe orizontală), iconițe animate, ecrane goale ilustrate, banda de vești (din cont), formular cu bară de progres, confetti la confirmare, urmărire cu glisor înainte/după, hartă cu grupuri de puncte; emailuri cu antet, pași și mesajul primăriei; panou: salut și mini-grafice, banda de termen, Ctrl+K și scurtături pentru operatori, vederea pe coloane cu „Anulează” (5 s), mod teren, raport lunar PDF cu bandă colorată. Teste: unitare + 41 în browser
- [x] Programări online (specificația: `docs/spec-programari.md`, decizii 11 nov.; terminate 12 nov.):
  - [x] Felia 1 – tabelele (servicii cu departament, ghișee, program și excepții, intervale blocate, programări, numerotare), RLS forțat; aceeași oră nu se poate da de două ori pe un ghișeu (regulă în bază, cu extensia btree_gist). Teste: izolare, suprapunere refuzată, anulate/expirate nu țin ora, două rezervări simultane (câștigă una). De verificat pe serverul de probă: rolul proprietar poate crea extensia btree_gist
    - [x] Felia 2 – funcția „Programări” (oprită implicit, pornită din Platformă → Funcții); Setări → Programări pentru admin: ghișee, servicii (durată, departament, ce se aduce, ghișee, aprobare), programul săptămânal cu pauze (și „copiază luni pe toată săptămâna”), excepții pe dată (închis / alt program, pe tot sau pe un ghișeu), previzualizarea orelor libere pe 7 zile; calculul orelor libere în ora României (fără 03:xx la ora de vară, fără dubluri la ora de iarnă, ghișee ocupate, intervale blocate, cel puțin o oră de acum). Jurnal de audit pentru fiecare modificare. Teste: 12 pentru calcul, 4 API, 1 în browser
    - [x] Felia 3 – mesajele: același mesaj nu pleacă de două ori (cheie de unicitate în bază, rezervată înainte de trimitere), mesaje tranzacționale și informative, limită de emailuri pe oră pe instituție (MESSAGES_PER_INSTITUTION_PER_HOUR, implicit 500) cu alertă pentru admini o dată pe oră; emailurile programărilor (confirmă, confirmată cu fișier de calendar .ics, așteaptă aprobarea, reamintire 24 h / 2 h, anulată, respinsă, mutată), data în ora României; Setări → Programări → „Textul emailurilor” (formula de adresare și contactul primăriei, cu jurnal). Teste: 2 pentru trimitere, 7 pentru calendar și emailuri, 1 API, pas nou în browser
    - [x] Felia 4 – pagina publică `/<primărie>/programari` (intrarea „Programări la ghișeu” pe pagina primăriei): serviciul (cu „ce aduci”), ziua și ora (două săptămâni odată, zilele pline dezactivate), datele (nume, email, telefon și notă opționale, cu avertizarea „nu scrie date sensibile”), ALTCHA + câmp-capcană. Ora e ținută 30 de minute; confirmarea din email se face doar cu butonul (POST, merge și fără JavaScript); neconfirmată la timp → expirată, ora se eliberează. Pagina „Programarea mea” din linkul din email: detalii, mutare, anulare (cu „Sigur?”), cu email și fișier de calendar la fiecare schimbare. Limite: o programare activă pe serviciu și cel mult 3 pe email (cu contactul primăriei în mesaj), plus limita pe oră de pe aceeași adresă IP (aceeași cu cea a sesizărilor, 10/oră; specificația cerea 5 – de reglat la nevoie). Linkuri criptate; ale altei primării, modificate sau de alt fel nu arată nimic. Două rezervări simultane pe ultima oră: câștigă una. Jurnal pentru fiecare pas. Teste: 10 API, 1 în browser (cu accesibilitate)
    - [x] Felia 5 – pagina „Programări” din panou (operator și admin; echipa de teren nu are acces): vederea pe zi (implicit azi) și pe săptămână, filtre pe ghișeu și serviciu, nume/telefon/email/notă pentru ghișeu. Acțiuni: a venit, finalizat, nu s-a prezentat (doar după oră), aprobă (email cu calendar), respinge și anulează (mesaj obligatoriu, trimis pe email), mută pe o oră liberă (cu mesaj opțional, email cu noul calendar). Blocarea unui interval sau a unei zile pe un ghișeu (programările existente rămân, personalul decide). Operatorul vede și schimbă doar programările serviciilor din departamentul lui (fără departament: nimic; ale altora: „nu există”); adminul vede tot. Programările nu se șterg. Jurnal cu autorul pentru fiecare acțiune. Emailurile programărilor, comune pentru cetățean și personal. Teste: 6 API, 1 în browser
    - [x] Felia 6 – reamintirile automate (lucrarea de la 5 minute, doar cu funcția pornită): cu 24 de ore și cu 2 ore înainte, doar pentru programările confirmate, fiecare o singură dată (marcată în bază în aceeași tranzacție + cheie de unicitate cu ora programării); fără reamintire dacă programarea tocmai a fost confirmată sau mutată în fereastra ei; după o mutare, reamintirile pleacă din nou pentru noua oră; nimic pentru anulate, neaprobate sau cu datele șterse. Emailul arată data exactă, ce trebuie adus și linkul „Mută sau anulează”. Rezervările neconfirmate la timp devin „expirate”. Teste: 6
    - [x] Felia 7 – datele personale: Setări → Programări → „Date personale” (după câte zile de la data programării se șterg numele, emailul, telefonul, nota și mesajul primăriei; 30–365, implicit 90; în jurnal). Ștergerea automată în lucrarea de la 5 minute (și cu funcția oprită); programarea rămâne, anonimă; linkul din email nu mai arată nimic. Setări → Date personale: căutarea, exportul și ștergerea la cererea cetățeanului cuprind și programările (cele viitoare se anulează). Informarea pe pagina de programare și pe pagina publică „Date personale”. De întrebat juristul: perioada implicită de 90 de zile și limitele 30–365. Teste: 4 API (+ cele existente actualizate), pași noi în browser
    - [x] Felia 8 – Programări → „Statistici” (operator: doar serviciile departamentului lui): perioade rapide (7/30/90 de zile, următoarele 14) sau alese; programări, câți au venit, rata de neprezentare (din programările încheiate), anulate (de cetățeni / de primărie), programările pe zile și pe servicii (cu bare), prima oră liberă acum pe fiecare serviciu și media. Teste: 1 API, pas nou în browser
    - [x] Felia 9 – pornirea pentru o primărie: comutatorul „Programări” din Platformă → Funcții și din asistentul „Implementează primărie nouă” (oprit implicit); la „Verificare și lansare” apare ce urmează (adminul primăriei configurează ghișeele, programul și serviciile); adminul primăriei vede pe prima pagină „Configurează programările” cât timp nu există niciun serviciu; butonul „Programări la ghișeu” de pe pagina publică apare doar când există cel puțin un serviciu activ. Teste: 1 API, pași noi în browser
    - [x] Felia 10 – testele finale în browser: programare completă (rezervare, confirmare cu buton, mutare, anulare), rezervare expirată (confirmarea întârziată refuzată, ora eliberată), doi cetățeni pe aceeași oră, audiență cu aprobare (cetățean → admin aprobă → cetățeanul primește calendarul), programare și confirmare doar de la tastatură, funcția oprită (404, fără buton), setările și calendarul personalului, statistici, asistentul pentru o primărie nouă. Toate cu verificarea de accesibilitate (axe). 49 de teste în browser, stabile la rulări repetate
- [x] Programări – îmbunătățiri (16 nov.):
  - [x] Sărbătorile legale: ghișeele se închid singure (lista din Codul muncii, art. 139, cu 6–7 ianuarie; Paștele și Rusaliile calculate pe fiecare an). Setări → Programări → Program și excepții: „Ghișeele sunt închise în sărbătorile legale” (implicit da, în jurnal) și lista din următorul an; o excepție „Alt program” în ziua sărbătorii o deschide. Teste: 6 unitare, 1 API, pas nou în browser
  - [x] Programarea făcută de funcționar (la telefon sau la ghișeu): „+ Programare nouă” în Programări (operator: serviciile departamentului lui; adminul: toate); serviciul, ziua, ora liberă (și în ora următoare), numele și telefonul sau emailul. Confirmată direct (și la serviciile cu aprobare); cu email, cetățeanul primește confirmarea cu calendarul și linkul de mutare; fără email, niciun mesaj. Jurnal cu autorul. Notă: căutarea din Setări → Date personale merge după email; programările doar cu telefon se șterg după perioada aleasă. Teste: 1 API, 1 în browser
  - [x] Lista zilei de tipărit: în Programări (vederea pe zi), „Tipărește lista zilei” cu filtrele alese; tabel cu ora, numele și numărul, serviciul, ghișeul, telefonul, nota și o căsuță „A venit” de bifat cu pixul; fără programările anulate; la tipar fără meniu și butoane; avertizarea că foaia are date personale. Teste: pas nou în browser (cu accesibilitate și modul tipar)
  - [x] Lista de așteptare: pe pagina de programare, „Anunță-mă dacă se eliberează o oră mai devreme” (doar emailul; ALTCHA + câmp-capcană, limita pe IP; răspuns mereu același). Confirmare din email (buton, fără JavaScript) și link „Nu mai vreau”. Lucrarea de la 5 minute trimite un singur email când apare o oră liberă mai devreme decât prima oră liberă de la înscriere (cu linkul care deschide direct serviciul), apoi înscrierea se șterge; neconfirmate după o zi și expirate după 30 de zile: șterse. Cel mult 5 înscrieri pe email. Export și ștergere la cerere (Setări → Date personale). Tabelă nouă cu RLS forțat. Teste: 1 bază de date, 6 API, 1 în browser
- [x] Harta în panou (17 nov.): Sesizări → „Hartă” (lângă Listă și Coloane), cu aceleași filtre și căutare ca lista; implicit sesizările deschise, cu „Și rezolvatele (30 de zile)”; punctele după stare, cu culoare și formă (de validat, în lucru, termen depășit, rezolvată), grupate când sunt multe; fereastra punctului cu numărul, categoria, termenul, adresa și „Deschide”; listă alternativă pentru tastatură și cititoare de ecran; cel mult 2.000 de puncte (cele mai noi, cu mesaj). Echipa de teren: „Listă | Hartă” în „Lucrările mele”, cu „Deschide” și „Navighează” din punct. Fără textul și emailul cetățeanului. Centrul hărții primăriei vine și în /auth/me. Teste: 3 API, 1 în browser + pas nou la echipa de teren
- [x] Harta pe serverul nostru (17 nov.): fundalul hărții poate fi un singur fișier PMTiles (harta României din OpenStreetMap, prin Protomaps), servit de Caddy la `/date-harta/` și desenat în browser (protomaps-leaflet), fără serviciu extern și fără plată pe afișare; aceeași setare NEXT_PUBLIC_MAP_TILE_URL (șablon de imagini sau fișier .pmtiles); pe server, imaginile se construiesc cu `/date-harta/romania.pmtiles`; `deploy/harta.sh` descarcă România (sau o zonă) și înlocuiește fișierul abia după verificare; Caddy: citire pe bucăți, fără recomprimare, limită separată pe IP; CSP: connect-src doar pentru un fișier de pe alt domeniu. Probat local (Timișoara și Arad, 12 MB) și Caddy în container. Teste: 1 unitar (ui), 1 pentru CSP
- [ ] Pe server: rulat o dată `./harta.sh` (după prima publicare)
- [x] „Adaugă un detaliu” pe pagina de urmărire (17 nov.): autorul trimite un text și/sau o poză nouă cât sesizarea e deschisă (nouă, validată, alocată, în lucru); poza verificată și re-codată fără metadate, ca la trimitere; cel mult 10 texte și 3 poze în plus, plus limita pe IP; susținătorul nu poate adăuga și nu vede ce a adăugat autorul; „Ce ai adăugat” pe pagină; în panou, textul apare la note („Cetățean”), iar pozele la „Poze adăugate de cetățean”; echipa (departamentul și responsabilul) primește email. Teste: 2 API, 1 în browser
- [x] „Distribuie” pe pagina de urmărire (17 nov.): doar pentru sesizările de pe harta publică, încă deschise (validată, alocată, în lucru), cu harta publică și susținerea pornite; se trimite linkul public „Mă afectează și pe mine” (fără poza, adresa sau emailul autorului), nu linkul personal de urmărire; meniul de distribuire al telefonului, WhatsApp, Facebook și „Copiază linkul”; previzualizare la distribuire (titlul public al sesizării). Poate distribui și susținătorul. Teste: 1 API, 1 în browser
- [x] „Aspect: Automat / Luminos / Întunecat” (17 nov.): în panou (meniul lateral) și în portal (jos pe fiecare pagină); implicit Automat (ca dispozitivul); alegerea e ținută într-un cookie fără date personale și aplicată de server încă de la prima afișare (fără clipire); logo-ul potrivit aspectului. Reparat pe parcurs: în modul întunecat, linkurile din meniul lateral, elementul ales din meniu și filtrele alese aveau text aproape invizibil (culori scrise direct). Teste: 1 unitar (culorile întunecate identice în ambele moduri), 2 în browser (cu verificarea contrastului pe paginile principale, în modul întunecat)
- [x] Harta orașului (17–18 nov.): avarii, anunțuri, lucrări, investiții, evenimente, obiective; funcția „Harta orașului” (oprită implicit, din Platformă → Funcții):
  - [x] Felia 1 – „Hartă” în meniul panoului (regula nouă: fiecare funcție terminată are loc în meniu)
  - [x] Felia 2–3 – punctele primăriei: tabelă nouă (tip, ce e afectat la avarii, titlu, detalii, adresă, loc, zonă ca cerc 10–5.000 m, stadiu în plan / în desfășurare / încheiat, perioadă, ascuns de pe harta publică), cu RLS forțat; nu se șterg (se încheie sau se ascund). Panou: Hartă → „Puncte pe hartă” (adaugă cu alegerea locului pe hartă, modifică, încheie; lista de acum sau toată), pe hartă ca straturi pornite/oprite, fiecare tip cu culoarea și semnul lui, zona desenată. Operator și admin; jurnal pentru fiecare acțiune. Teste: 2 bază de date, 3 API, 1 în browser
  - [x] Felia 4 – pentru cetățeni: harta publică cu straturi (Sesizări și fiecare tip; pagina există și doar cu harta orașului pornită), lista punctelor sub hartă, „Acum în oraș” pe pagina primăriei (în desfășurare, avariile și anunțurile primele, cel mult 5), pagina fiecărui punct (stadiu, perioadă, loc, zonă, detalii, hartă mică; rămâne și după încheiere). Doar punctele publice, în plan sau în desfășurare; fără câmpuri interne. Teste: 1 API, 1 în browser
  - [x] Felia 5 – „Anunță-mă pentru zona mea” (pe harta publică): locul ales pe hartă, raza (300 m – tot orașul), tipurile, emailul; ALTCHA + câmp-capcană + limita pe IP; confirmare din email (buton, fără JavaScript) și „Nu mai vreau” în fiecare email; lucrarea de la 5 minute trimite „nou” când apare ceva public în zonă (zonele se suprapun) și „încheiat” la final, fiecare o singură dată; abonarea ține un an; neconfirmate după o zi: șterse; cel mult 3 pe email; export și ștergere la cerere; funcția oprită: fără emailuri. Tabelă nouă cu RLS forțat. Teste: 1 bază de date, 4 API, 1 în browser
  - [x] Felia 6 – pornirea din asistentul „Implementează primărie nouă” (cu pasul următor la „Verificare și lansare”), îndemnul „Harta orașului e pornită… Adaugă pe hartă” pe prima pagină a adminului cât timp nu există niciun punct, testele în browser (panou, cetățeni, abonare), stările de pe site-ul de prezentare (claude.ai) actualizate după cod: Programări, Harta publică, Avarii și anunțuri → Gata; Tablou de bord → În pregătire; Inventar QR → Planificat
- [x] Mai ușor de folosit (18–24 nov.):
  - [x] Portal: tipurile din „Ce poți raporta” deschid formularul cu tipul ales; progresul formularului numără doar ce e obligatoriu (loc, tip, email); cifrele pe ultimele 30 de zile, cu o frază în loc de zerouri; scurtăturile pe un rând. Teste: 1 API, 2 în browser
  - [x] Panou: „Harta orașului” în meniu în locul hărții dublate (harta și „Pe etape” țin de „Sesizări”); „Coloane” → „Pe etape”, „Rapoarte” → „Statistici”; cartonașele cu cifre la fel peste tot („Încă fără date” în loc de liniuțe); pe telefon meniul sub butonul „Meniu”. Teste: 2 în browser
  - [x] Panou: lista goală spune ce urmează; scurtăturile de tastatură la cerere; „Ascunde sesizările neconfirmate” ca bifă separată, cu explicație; o propoziție sub fiecare filă din Setări; „verificare în doi pași” în loc de „2FA”; „Dezactivează” roșu doar cât cere confirmarea. Teste: 2 în browser
  - [ ] Ghid „Primii pași” pentru un angajat nou (amânat)
- [x] Accesul cetățenilor (24 nov.):
  - [x] Numele, opțional, în formular (completat din cont): vizibil doar personalului, în exportul de date, șters odată cu emailul (la cerere, la respingerea celor neconfirmate, după perioada de păstrare); „Date personale” actualizată; întrebare pentru jurist (OG 27/2002, ROeID). Coloană nouă. Teste: 4 API, 3 în browser
  - [x] După o sesizare fără cont: „Ține-ți sesizările într-un singur loc” (opțional; ascuns pentru cine e în cont). Teste: 2 în browser
  - [x] Setări → „Pe site-ul primăriei” (doar admin): adresa formularului, butonul de copiat pentru site (în culoarea primăriei sau a site-ului gazdă), codul QR (SVG, de descărcat) și afișul A4 de tipărit; generate în panou, fără serviciu extern. Teste: 2 în browser
- [ ] Testul de stres pe serverul de probă (după alegerea hostingului) + test extern (pentest)
- [x] Găzduire aleasă (28 oct.): **Hetzner** (Germania), copiile într-un Storage Box din Finlanda; email: Brevo (SMTP; exemplele din `deploy/.env.example` și pașii din `deploy/README.md`, 12 nov.). Comparația: `docs/hosting-comparatie.md`
- [x] Pachetele pentru server și publicarea automată (28 oct.): `deploy/` (containere, Caddy cu HTTPS și limite, copii criptate, probă lunară de restaurare, supraveghere la 5 minute + din GitHub orar, publicare probă → real cu aprobare și revenire automată). Probat local în OrbStack; pașii proprietarului: `deploy/README.md`
- [ ] Prima publicare pe serverul de probă (după cumpărarea serverelor) + testul de stres și ZAP acolo
- [ ] De verificat pe probă: rolul proprietar al bazei fără drepturi de administrator (acum e administratorul containerului, ca în teste)
- [ ] Când imaginea bazei se reconstruiește peste date existente (server sau calculatorul local) cu un PostGIS mai nou (ex. 3.6 → 3.7): rulat o dată `SELECT postgis_extensions_upgrade();` (din 12 nov. imaginea instalează PostgreSQL și PostGIS împreună, din același depozit)
- [x] Site de prezentare – design ales (28 oct.): „B în culorile A – grilă estompată” (modelele: https://claude.ai/artifact/Rta5Ev1LfNZNJ69LQymPAB, plus varianta pe telefon). Texte neutre (instituții, utilități, alte organizații), logo-ul real, secțiuni interactive (configurator cu sigla, panou de încercat, jurnal de falsificat, pași, înainte/după)
- [x] Site de prezentare construit (28 oct.): apps/site (http://127.0.0.1:3004), după modelul ales; toate secțiunile și demonstrațiile interactive; logo din configurare; căutarea duce în portal (cu textul completat); adresa de contact din setări (SITE_CONTACT_EMAIL); pagini legale cu text de completat; pe server: domeniul SITE_DOMAIN în Caddy. Teste: 7 unitare, 2 în browser (cu accesibilitate și telefon)
- [ ] Site de prezentare: formularul „Cere o demonstrație” și textele legale (după răspunsurile juristului); imagini reale din platformă
- [ ] Notificări pe telefon (web push): după pilot, doar dacă e nevoie (pe iPhone merg doar cu site-ul pus pe ecranul principal)

## De făcut din design, în pașii următori

- „Adaugă un detaliu” și „Distribuie”: gata (17 nov.)
- Pasul 5: duplicate („O sesizare similară la 40 m”), statistici și „Rezolvate recent” pe pagina primăriei, alegerea primăriei după locație și județul în listă, adresă automată (geocodare)

## Decizii deschise

- [x] Cont GitHub: proprietarul are cont (repository privat de creat la B2)
- [ ] Numele final al produsului (verificare domeniu .ro/.com, OSIM, TMview, specialist PI)
- [ ] Hosting: VPS cu Docker Compose sau cloud gestionat; regiunea (UE, de preferat România)
- [ ] Furnizori: SMS, email tranzacțional (SPF/DKIM/DMARC pe domeniu), geocodare (harta: pe serverul nostru, din 17 nov.)
- [ ] Stocare fișiere S3-compatibilă: furnizor de producție și emulator local (de decis la Pasul 1)
- [ ] Instituția-pilot, persoana responsabilă, DPO-ul instituției
- [ ] Data țintă a pilotului
- [ ] Plan de preț și structura contractuală (persoană împuternicită / operator asociat)
- [ ] Răspunsurile juristului: lista din `docs/intrebari-jurist.md` (site de prezentare + pilot)
- [x] Domenii: sesizo.ro și sesizo.com înregistrate (21 oct.); site de prezentare ales: varianta B+ (modele)
- [ ] Exportul celor 3 ecrane de design în `docs/design/`

## Note tehnice

- Login: o singură adresă pentru toate instituțiile; instituția se află din email prin funcția `auth_find_login_candidate`. Sesiunea se citește prin `auth_resolve_session`. Sunt singurele funcții SECURITY DEFINER (un test pică dacă apare alta).
- Emailul personalului e unic la nivel de platformă (nu doar per instituție), ca login-ul să fie neambiguu. Efect secundar mic: la crearea unui cont se poate afla că emailul există deja în altă instituție. De reevaluat la Partea B.
- Rolul proprietar local (`sesizo_owner`) e superuser doar în dezvoltare. În producție: proprietar fără superuser, dar cu BYPASSRLS (necesar pentru cele două funcții de autentificare), separat de rolul aplicației.
- Producție: reverse proxy-ul trimite `/api/*` direct la API (fără prefix) și restul la aplicația Next.js. API-ul trebuie pornit cu `TRUST_PROXY` corect, altfel limita de cereri vede doar IP-ul proxy-ului.
- Testare end-to-end în browser (Playwright + axe) pentru portalul public: de adăugat la Pasul 1B, odată cu formularul de sesizare.
- Next.js 16.4: o pagină care apelează `notFound()` (ex. primărie inexistentă) primește de la server un „error shell” (`<html id="__next_error__">`), iar textul 404 apare după încărcarea JavaScript. Reprodus într-o aplicație Next minimă – comportament al framework-ului. Verificat cu Playwright: în browser pagina finală are `lang="ro"` și titlul corect. Fără JavaScript pagina rămâne goală – de urmărit la actualizările Next.
- ✓ GitHub Actions fixate pe commit SHA (Pasul 6C); la actualizare: noul SHA + versiunea în comentariu.
- Telemetria Next.js și Turborepo e dezactivată (local și în CI).
- Conturile de cetățean (ulterior) vor sta într-o tabelă separată `citizens`, globală, iar sesizările vor avea `citizen_id` opțional plus date de contact verificate.
