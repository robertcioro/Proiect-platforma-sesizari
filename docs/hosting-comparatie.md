# Unde găzduim platforma – comparație (28 octombrie 2026)

Documentul te ajută să alegi firma la care închiriem serverele: unul **de probă** (doar date
fictive) și unul **real** (primăriile și cetățenii). Prețurile sunt **estimative**, în euro pe lună,
fără TVA, adunate din surse publice în octombrie 2026. Le confirmăm la comandă: unii furnizori
și-au schimbat prețurile de două ori anul acesta.

## Ce are nevoie platforma

- 1 server pentru aplicație (portal, panou, API) și baza de date PostgreSQL cu PostGIS (hartă).
- Spațiu pentru poze (câțiva GB la început).
- Copii de siguranță zilnice, **în altă locație** decât serverul.
- Trimiterea emailurilor (confirmări, alerte): un serviciu separat (vezi mai jos).
- La început (pilot, 1–5 primării), un singur server real e suficient. Testul de stres de pe laptop
  a dus fără erori 20 de sesizări pe secundă, adică mult peste ce are nevoie un oraș mare.

## Variantele

### A. Hetzner (Germania sau Finlanda)

- **Unde stau datele:** în UE (Germania sau Finlanda). Firmă germană.
- **Preț estimat:** aproximativ **30–70 €/lună** pentru probă și real, cu copiile de siguranță.
  Este cea mai ieftină variantă.
- **Ce e inclus:** doar serverele. Baza de date, actualizările și copiile de siguranță le
  instalăm și le automatizăm noi.
- **Minusuri:**
  - Hetzner nu are bază de date administrată de ei;
  - prețurile au crescut de două ori în 2026, unele cu peste 100%;
  - unele modele ieftine nu se mai pot comanda.
- **Potrivit dacă:** contează în primul rând costul.

### B. Scaleway (Franța; centre la Paris, Amsterdam, Varșovia)

- **Unde stau datele:** în UE. Firmă franceză.
- **Preț estimat:** aproximativ **60–120 €/lună**.
- **Ce e inclus:** **bază de date administrată de ei**, cu PostGIS, copii de siguranță și
  actualizări făcute de ei. Variantă cu server de rezervă: ~21 €/lună doar baza de date mică.
- **Minusuri:** mai scump decât A; datele nu stau în România.
- **Potrivit dacă:** vrei cât mai puțină administrare de servere.

### C. OVHcloud – zona din București (Local Zone)

- **Unde stau datele:** **în România** (București). Copiile de siguranță stau într-un alt centru
  OVH din UE. Firmă franceză, unul dintre cei mai mari furnizori europeni.
- **Preț estimat:** aproximativ **70–110 €/lună**. Un server de 2 nuclee și 8 GB costă ~37–45 €/lună.
- **Ce e inclus:** servere și spațiu pentru poze în București. Baza de date administrată de ei
  nu există în zona București, deci o instalăm și o automatizăm noi pe server, ca la A.
- **Minusuri:**
  - zona București e mai nouă (din 2025) și are mai puține servicii decât centrele mari OVH;
  - OVH a anunțat o nouă schimbare de prețuri din 1 octombrie 2026.
- **Potrivit dacă:** contează să le poți spune primăriilor „**datele stau în România**”.

### D. Furnizor românesc (de exemplu GTS sau un centru M247 din București)

- **Unde stau datele:** în România. Contract românesc, factură în lei.
- **Preț estimat:** aproximativ **30–80 €/lună**.
- **Ce e inclus:** de obicei doar servere (VPS). Restul îl automatizăm noi, ca la A.
- **Minusuri:**
  - mai puține servicii;
  - copiile de siguranță în altă locație trebuie căutate separat;
  - certificările de securitate (ISO 27001) trebuie verificate la fiecare firmă în parte.
- **Potrivit dacă:** primăriile cer explicit o firmă românească.

### De ce nu Amazon, Microsoft sau Google

Sunt firme americane. Legea americană (CLOUD Act) le poate obliga să predea date, chiar dacă
serverul e în UE. Pentru date ale cetățenilor și ale primăriilor, un furnizor european e mai ușor de
apărat în fața juristului și a primăriilor. Nici Microsoft nu are încă o regiune cloud deschisă în
România.

### Cloudul Guvernamental (STS) – nu se potrivește acum

Cloudul Privat Guvernamental a devenit operațional în 2026. E obligatoriu pentru administrația
centrală, iar primăriile îl pot folosi, dar nu sunt obligate. Nu am găsit o cale prin care o firmă
privată să găzduiască acolo o platformă pentru mai multe primării. De întrebat juristul dacă
vreo primărie ar putea cere asta.

## Comparație pe scurt

|                                       | A. Hetzner | B. Scaleway | C. OVH București   | D. Românesc |
| ------------------------------------- | ---------- | ----------- | ------------------ | ----------- |
| Datele în România                     | ✗ (UE)     | ✗ (UE)      | ✓                  | ✓           |
| Bază de date administrată de furnizor | ✗          | ✓           | ✗                  | ✗           |
| Preț estimat (probă + real)           | 30–70 €    | 60–120 €    | 70–110 €           | 30–80 €     |
| Copii de siguranță în altă locație    | de adăugat | ✓           | ✓ (alt centru OVH) | de căutat   |
| Furnizor mare, european               | ✓          | ✓           | ✓                  | variază     |

## Recomandarea mea

**C. OVHcloud București.** Diferența de cost față de cea mai ieftină variantă e de câteva zeci de
euro pe lună. În schimb, ai un argument foarte bun la primării: datele cetățenilor stau în România,
la un furnizor european mare, cu copiile de siguranță în alt centru din UE. Partea pe care OVH nu o
administrează (baza de date) o automatizez eu: instalare, copii zilnice, verificarea că se pot
restaura, actualizări.

Dacă juristul spune că o locație în UE e suficientă și vrei cât mai puțină administrare,
alternativa e **B. Scaleway**.

## Ce mai trebuie ales (servicii externe)

1. **Trimiterea emailurilor** (obligatoriu): un serviciu european cu contract de prelucrare a
   datelor (DPA), de exemplu Brevo sau Mailjet (ambele din Franța). Cost: de la 0 la ~25 €/lună,
   după numărul de emailuri.
2. **Monitorizarea** (te anunță dacă platforma nu merge): o putem instala pe serverul nostru,
   fără cost, sau putem folosi un serviciu extern.

## Ce faci tu după ce alegi (îți dau pașii exacți)

1. Îți faci cont la furnizor **pe firmă** (pentru factură) și adaugi plata.
2. Cumperi serverele pe care ți le indic (2 clicuri pe fiecare).
3. Pui datele de acces **direct în GitHub** (Settings → Secrets), cu pașii mei. **Eu nu primesc
   parole sau chei**: publicarea pe server o face GitHub, automat, după ce trec toate verificările.
4. Legi domeniile (`proba.sesizo.ro`, `sesizo.ro`) de servere, din contul de la firma de domenii.

## Ce fac eu

- Scripturile care pregătesc serverul de la zero, identic de fiecare dată.
- Publicarea automată din GitHub: probă → real, fără oprire, cu buton de „înapoi”.
- Copiile de siguranță zilnice în altă locație, plus o probă lunară de restaurare.
- Serverul din față (Caddy): HTTPS automat și limite de cereri pe paginile publice.
- Testul de stres și scanările de securitate, repetate pe serverul de probă.

**De verificat pe serverul de probă:** baza de date folosește roluri separate, securitate pe rânduri
(RLS) și funcții speciale. Le testăm acolo înainte de prima primărie.

## Surse (consultate pe 28 octombrie 2026)

- Hetzner, creșteri de preț 2026:
  [Better Stack](https://betterstack.com/community/guides/web-servers/hetzner-cloud-review/),
  [WZ-IT](https://wz-it.com/en/blog/hetzner-price-increase-june-2026-cpx-ccx-alternatives),
  [rscomputers](https://rscomputers-ks.com/hetzner-price-increase-2026-move-servers/),
  [Bitdoze](https://www.bitdoze.com/hetzner-cloud-cost-optimized-plans/)
- Hetzner fără bază de date administrată: [Sliplane](https://frontend.sliplane.io/blog/5-cheap-ways-to-host-postgres)
- Scaleway, prețuri PostgreSQL: [Scaleway](https://www.scaleway.com/en/pricing/managed-databases/),
  [HostStack](https://hoststack.dev/blog/scaleway-postgresql-pricing-2026); PostGIS:
  [Scaleway](https://www.scaleway.com/en/managed-postgresql-mysql/)
- OVHcloud București (Local Zone):
  [regiuni OVHcloud](https://www.ovhcloud.com/en-ca/about-us/global-infrastructure/regions/),
  [centrul București](https://www.ovhcloud.com/en/datacenter/europe/romania/bucharest/),
  [roadmap OVHcloud](https://github.com/ovh/infrastructure-roadmap/issues/465); prețuri:
  [listă OVHcloud](https://www.ovhcloud.com/en/public-cloud/prices/),
  [anunț prețuri octombrie 2026](https://blog.ovhcloud.com/en/posts/public-cloud-pricing-update-october-2026/),
  [VPSBenchmarks](https://www.vpsbenchmarks.com/hosters/ovhcloud)
- Furnizori români: [GTS](https://www.gts.ro/shop/core-vps.php?language=romanian),
  [is*hosting / M247](https://ishosting.com/en/vps/ro)
- Microsoft în România: [Romania Insider](https://www.romania-insider.com/business/microsoft-first-data-center-romania-sources)
- Cloudul guvernamental: [OUG 89/2022](https://lege5.ro/gratuit/gezdambxhe2to/ordonanta-de-urgenta-nr-89-2022-privind-unele-masuri-pentru-adoptarea-sistemului-de-guvernanta-a-platformei-de-cloud-guvernamental-precum-si-pentru-stabilirea-cadrului-legal-de-organizare-si-functiona),
  [Business24](https://business24.ro/cloud-guvernamental/institutii-publice-migrare-aplicatii-infrastructura-guvernamentala-1664270),
  [Northdan](https://northdan.com/fonduri-europene/pnrr-c7-cloud-context/)
