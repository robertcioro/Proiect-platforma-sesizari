# Raport de securitate și stres – 29 octombrie 2026

Totul s-a făcut **doar pe laptop**, pe baza de test, cu **date fictive**. Nimic nu a ieșit în afară.

## Pe scurt

| Ce am verificat                                               | Rezultat                                           |
| ------------------------------------------------------------- | -------------------------------------------------- |
| Atac controlat pe toate cele 114 rute ale serverului          | 2 probleme găsite, **reparate**                    |
| Scanare automată a codului (Semgrep)                          | 7 avertismente, **reparate**; acum 0               |
| Parole sau chei scăpate în cod, în tot istoricul (gitleaks)   | **0**                                              |
| Scanare „ca un hacker” a portalului și a panoului (OWASP ZAP) | **0 probleme grave**                               |
| Test de stres: 59.160 de cereri în 5 minute și jumătate       | **0 erori de server, 0 date pierdute sau dublate** |
| Teste automate (toate)                                        | 408 teste de cod + 33 în browser, toate trec       |

## Ce s-a adăugat pentru securitate

1. **Chei de securitate (passkeys)**: amprentă, Face ID, Windows Hello sau o cheie fizică. Sunt
   obligatorii pentru proprietarul platformei; după prima cheie, codul de 6 cifre nu mai e acceptat
   pentru acest cont. Cheile nu pot fi folosite pe un site fals.
2. **Reconfirmarea identității** pentru acțiunile periculoase. Dacă au trecut peste 5 minute de la
   intrare, panoul cere din nou codul sau cheia. Exemple: ștergerea datelor unui cetățean, modul
   suport, lansarea sau suspendarea unei primării.
3. **Alerte pe email**:
   - intrare de pe un dispozitiv nou;
   - cont blocat;
   - cheie adăugată sau ștearsă;
   - intrarea echipei platformei în panoul primăriei (adminii primăriei află cine, când și de ce);
   - acțiunile importante ale platformei (află toți proprietarii ei).
4. **Jurnal imposibil de falsificat pe ascuns.** Fiecare rând e legat de cel dinainte printr-o
   amprentă calculată de baza de date. În Setări → Jurnal apare „Jurnal verificat: … neatinse” sau o
   alertă cu data rândului modificat.
5. **Limite mai stricte**:
   - proprietarul platformei: sesiune de 8 ore, ieșire după 60 de minute fără activitate;
   - o interogare se oprește după 15 secunde;
   - o operație lăsată deschisă în baza de date se închide după 30 de secunde.
6. **Verificări automate la fiecare modificare a codului**, în GitHub: Semgrep, gitleaks și ZAP.
7. **Apărare împotriva bibliotecilor „otrăvite”.** O versiune nouă a unei biblioteci se folosește
   abia după 7 zile de la apariție, timp în care versiunile compromise sunt de obicei descoperite și
   retrase. Excepțiile (corecturi urgente de securitate) sunt notate, cu motivul, în
   `pnpm-workspace.yaml`.
8. **Fluxul vechi cu cod de 6 cifre pe email** a fost scos complet (portal și server).

## Ce a găsit atacul controlat (și s-a reparat)

| Problemă                                                                                 | Gravitate                                                  | Ce s-a făcut                             |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------- |
| Caracterul invizibil „nul” (cod 0) în adresă sau într-un text dădea eroare internă (500) | mică: nu dădea acces la date, dar umplea jurnalul de erori | Refuzat peste tot cu un mesaj clar (400) |
| Un răspuns fals la adăugarea unei chei de securitate nu „consuma” provocarea             | mică: trebuia aceeași sesiune                              | Provocarea se consumă la prima încercare |
| Criptarea (AES-GCM) nu impunea lungimea completă a sigiliului                            | mică                                                       | Lungimea e impusă la decriptare          |

Ce a încercat atacul și **nu a reușit**:

- Personalul unei primării a încercat să citească sau să modifice sesizări, oameni, departamente,
  categorii, șabloane, poze sau chei ale altei primării. Încercarea a fost făcută pe toate rutele,
  cu date valide.
- Un operator sau un executant a încercat rutele de administrare și de platformă, iar un admin de
  primărie, rutele platformei.
- Fără cont, s-a încercat orice rută care nu e publică. Răspunsul a fost mereu 401.
- Cookie-uri inventate, modificate sau folosite după ieșire.
- Antete sau câmpuri care încearcă să „schimbe primăria”.
- Câmpuri în plus în formularul public: status, primărie, număr de înregistrare. Au fost ignorate.
- Texte cu cod HTML sau SQL: s-au salvat ca text simplu, fără să fie rulate.
- Coordonate în afara României sau absurde: refuzate.
- Fișiere false:
  - un program redenumit „poza.jpg”;
  - un SVG cu cod;
  - o „bombă” de pixeli;
  - o poză cu cod HTML lipit la final, din care s-a salvat doar imaginea, refăcută de la zero.
- Ocolirea limitei de încercări prin antetul X-Forwarded-For.
- JSON uriaș (peste 100 KB) sau stricat: refuzat, fără detalii interne în răspuns.

## Testul de stres

Rulat cu k6 pe laptop (8 GB RAM): API-ul și baza de date pe același laptop, fără server din față.

| Scenariu   | Ce a simulat                                                               | Rezultat                                                                           |
| ---------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Cetățeni   | De la 2 la 20 de sesizări pe secundă, o treime cu poză (1.859 de sesizări) | 0 erori; 95% sub **92 ms**                                                         |
| Vizitatori | 100 de oameni care citesc pagina primăriei, harta și cifrele               | 95% sub **205 ms**; vezi nota                                                      |
| Operatori  | 20 de operatori care validează deodată aceleași sesizări                   | 0 erori; 726 de ciocniri tratate corect („deja luată de altul”); 95% sub **42 ms** |
| Val brusc  | De la 10 la 300 de vizitatori în 10 secunde                                | 0 erori; 95% sub **99 ms**                                                         |
| Roboți     | Ghicirea parolei și sesizări în masă, cu limitele reale                    | Toți opriți (anti-spam sau limită de încercări)                                    |

**Verificarea datelor după stres:**

- coduri duble: **0**;
- numere de înregistrare duble: **0**;
- sesizări fără istoric: **0**;
- rânduri de jurnal în afara lanțului: **0**;
- lanțuri de jurnal rupte: **0**.

**Nota la „Vizitatori”:** 259 de cereri (1,25%) au fost respinse într-o singură secundă, la pornire.
Atunci, 100 de vizitatori virtuali au deschis deodată aproximativ 400 de conexiuni, iar macOS ține la
coadă cel mult 128. Serverul nu a dat nicio eroare, iar la valul de 300 de vizitatori de după nu a
mai respins nimic. Pe serverul real (Linux, coadă de 4.096 de conexiuni, Caddy în față) nu se
aplică; de verificat la testul pe serverul de probă.

Cum se rulează din nou: `pnpm --filter @sesizo/e2e stress` (aproximativ 8 minute).

## Ce rămâne (înainte de lansare)

1. **Testul de stres pe serverul de probă**, după ce alegem hostingul: aceleași scenarii, plus mai
   multe servere API.
2. **Limite pentru paginile publice, în serverul din față** (Caddy/Nginx). Acum doar formularele și
   intrarea au limite.
3. **Copie zilnică a ultimei amprente a jurnalului, în afara bazei de date** (de exemplu pe email).
   Lanțul descoperă orice modificare și orice ștergere din mijloc, dar nu și ștergerea ultimelor
   rânduri.
4. **Pulsul platformei și limitele de încercări țin minte în memoria serverului.** Cu mai multe
   servere API trebuie Redis.
5. **Test extern (pentest) făcut de o firmă specializată**, pe serverul de probă.
6. **Avertismente ZAP de urmărit** (niciunul grav):
   - stilurile scrise direct în pagină (CSP `unsafe-inline`), necesare pentru culorile primăriei și
     hartă;
   - antetul COEP, care ar bloca imaginile hărții.
