# Brief de proiect: platformă de sesizări cetățenești pentru instituții publice

Data documentului: 14 octombrie 2026
Scop: document de predare pentru Claude Code. Rezumă tot ce s-a stabilit într-o conversație anterioară (în Claude, chat) despre produs, design, arhitectură, infrastructură, plan de lucru și nume. Citește-l integral înainte de a scrie cod. Ce e marcat „PROPUS" nu a fost confirmat de client; ce e marcat „DESCHIS" trebuie decis înainte de a merge mai departe.

---

## 1. Contextul

- Proprietarul proiectului este o persoană din România (Timișoara), care vrea să construiască și să vândă software pentru **instituții publice** (primării, servicii publice).
- Lucrează pe **MacBook**, cu **VS Code** și Claude Code.
- Ideea inițială a fost o aplicație de **programări** pentru instituții publice. După o analiză a mai multor idei (vezi secțiunea 12), s-a ales ca prim produs o **platformă de sesizări cetățenești** (de tip „Fix My Street"), cu posibilitatea de a o extinde ulterior într-un „portal al cetățeanului" (programări, coadă la ghișeu, depunere cereri, plăți online).
- Produsul se vinde ca **abonament** către instituții, deci arhitectura trebuie să fie **multi-tenant** de la început.
- Un proiect vechi, numit `trimsuite` (Expo / React Native, componente de programări), nu are legătură cu acesta și a fost șters. Platforma nouă începe într-un **folder nou, gol**.

## 2. Ce este produsul

Un cetățean raportează o problemă (groapă, bec ars, gunoi etc.) cu poză și locație. Sesizarea ajunge la instituție, este validată, alocată unui departament, rezolvată, iar cetățeanul vede fiecare pas. Instituția are un panou de lucru cu termene (SLA), rapoarte și statistici.

Principii de produs:
1. **Raportare în sub 60 de secunde**, fără cont obligatoriu.
2. **Transparență**: cetățeanul vede statusul în cuvinte simple și mesajele primăriei.
3. **Responsabilizare**: termene, alerte de depășire, rapoarte.
4. **Adopție internă**: dacă funcționarii nu actualizează statusurile, platforma pare moartă. Interfața internă trebuie să fie foarte rapidă și clară.
5. **Multi-tenant**: o singură aplicație, mai multe instituții, cu configurări și branding separate.

## 3. Roluri și interfețe

Sunt 5 roluri, dar la MVP se construiesc doar **2 aplicații frontend** peste un singur backend.

| Rol | Cine | Dispozitiv | Ecrane principale | Fază |
|---|---|---|---|---|
| Cetățean (public) | Oricine, fără cont obligatoriu | Telefon, PWA | Sesizare nouă, confirmare, urmărire, hartă publică | MVP |
| Operator / dispecerat | Funcționar de registratură | Desktop | Listă sesizări, detaliu, hartă, îmbinare duplicate, răspunsuri-șablon | MVP |
| Executant (teren) | Echipe de intervenție | Telefon | Lista mea de lucrări, detaliu, închidere cu poza „după" | Faza 2 |
| Admin instituție | Șef de serviciu, administrator IT | Desktop | Utilizatori și roluri, categorii și termene, departamente, șabloane, dashboard, rapoarte, jurnal de audit | Faza 2–3 |
| Super-admin platformă | Proprietarul produsului | Desktop | Instituții (tenanți), creare cont, branding | Mai târziu |

Decizii:
- Operatorul, adminul și conducerea sunt **o singură aplicație de personal**, cu meniuri în funcție de rol.
- Interfața de teren este aceeași aplicație de personal, cu un afișaj simplificat pe telefon, pentru rolul „executant".
- Super-admin-ul poate aștepta: primele 1–3 instituții se creează printr-un script sau direct în baza de date.

Estimare: aproximativ **12 ecrane** pentru MVP (cetățean 4, operator 4, executant 2, admin 2) și aproximativ 25 pentru produsul complet.

## 4. Funcționalități

**Cetățean**
- Raportare: poză, locație pe hartă (GPS sau pin manual), categorie, descriere opțională.
- Raportare fără cont (email sau telefon verificat) sau cu cont.
- Detectarea duplicatelor din apropiere („Altcineva a raportat deja asta, vrei să o susții?").
- Urmărirea statusului, istoric, notificări (email, SMS, ulterior push).
- Hartă publică cu sesizări filtrabile după categorie și status.
- Poză „după" încărcată de instituție la rezolvare, evaluare de către cetățean (mulțumit / nemulțumit), cu redeschidere.

**Operator / dispecerat**
- Coadă de sesizări noi: validare, redirecționare sau respingere **cu motiv obligatoriu, afișat cetățeanului** (ex. „competența aparține Companiei de Apă").
- Alocare către departament sau echipă, cu termen limită (SLA) pe categorie.
- Îmbinarea duplicatelor.
- Răspunsuri-șablon.

**Executant**
- Listă de lucrări pe telefon, hartă și navigare, schimbarea statusului, poze înainte și după, notițe, cerere de materiale sau escaladare.

**Administrator**
- Configurare categorii, departamente, SLA-uri, reguli de rutare.
- Dashboard: număr de sesizări, timp mediu de rezolvare, rată de rezolvare, depășiri de termen, zone problematice (heatmap).
- Rapoarte exportabile.

**Categorii tipice:** drumuri și trotuare, iluminat public, salubritate și gunoaie, spații verzi și copaci, câini fără stăpân, parcări ilegale, clădiri periculoase, semafoare și marcaje, zgomot, apă și canalizare (adesea redirecționate către operatori externi).

## 5. Ciclul de viață al sesizării

Statusuri: **Nouă → Validată → Alocată → În lucru → Rezolvată** (sau **Respinsă / Redirecționată**) **→ Închisă**.

- Fiecare schimbare de status se înregistrează în istoric (cine, când, notă).
- Respingerea și redirecționarea cer motiv, vizibil cetățeanului.
- Orice sesizare are `due_at` calculat din SLA-ul categoriei.
- Alertă înainte de depășirea termenului. Depășirea se afișează clar (culoare, text și semn „!", nu doar culoare).

## 6. Model de date (simplificat, punct de pornire)

Fiecare tabelă de date de business poartă `institution_id` (multi-tenant).

```
Institution (id, name, settings, branding)
Department (id, institution_id, name, email)
Category (id, institution_id, name, default_department_id, sla_hours)
User (id, institution_id, role, name, email, phone)
Report (id, institution_id, category_id, status, description,
        lat, lng, address, reporter_id/contact, created_at,
        due_at, duplicate_of, is_public)
Attachment (id, report_id, type[before|after|citizen], url)
StatusHistory (id, report_id, from, to, by_user, note, at)
Comment (id, report_id, author, visibility[public|internal], text)
Assignment (id, report_id, department_id, assignee_id, deadline)
Notification (id, report_id, channel, sent_at, status)
```

Cerințe:
- Izolare strictă între tenanți (teste automate: un utilizator dintr-o instituție nu poate vedea date din alta).
- PostgreSQL cu **PostGIS** pentru interogări geografice (duplicate, heatmap).
- Jurnal de audit pentru acțiunile personalului.

## 7. Aspecte legale și de conformitate (România / UE)

Informații de lucru. Trebuie confirmate cu un jurist și cu responsabilul cu protecția datelor (DPO) al instituției.

- **Cadrul legal:** sesizările sunt petiții în sensul **OG 27/2002**, cu termen de răspuns de 30 de zile. SLA-ul din aplicație trebuie să țină cont de asta. Pentru informații publice se aplică și Legea 544/2001.
- **GDPR:** minimizarea datelor, perioade de retenție definite, contract de prelucrare cu instituția (de stabilit dacă produsul este persoană împuternicită), registru de prelucrări, loguri de acces. Datele de contact ale cetățeanului **nu se afișează public**. Pozele pot conține fețe sau numere de înmatriculare: nevoie de blurare automată sau politică clară. Se elimină datele **EXIF** (locația exactă din metadatele pozelor). Pentru prelucrări sensibile sau la scară, posibilă evaluare de impact (DPIA). Notificarea unei breșe în 72 de ore.
- **Moderare:** sesizările publice pe hartă trebuie validate înainte de afișare (insulte, date personale).
- **Anti-abuz:** CAPTCHA prietenos cu confidențialitatea, limită pe zi per contact, verificare prin cod SMS sau email.
- **Accesibilitate:** standardele **WCAG** pentru partea publică (obligație pentru instituții publice în UE). Verificare cu cititor de ecran și navigare doar de la tastatură.
- **Hosting:** date stocate în UE, de preferat România sau o țară UE.
- **Achiziție:** instituțiile cumpără prin SEAP/SICAP, iar pentru valori mici se poate face achiziție directă.

## 8. Arhitectură și stack

**Structura repository-ului (monorepo) – PROPUS**
```
apps/public     portalul cetățeanului (PWA)
apps/staff      aplicația de personal (operator, executant, admin)
apps/api        backend, toată logica și permisiunile
packages/ui     componente și token-uri de design comune
packages/shared tipuri și reguli comune (statusuri, roluri)
docs/           documentație, design, plan
```

**Stack – PROPUS (neconfirmat; DESCHIS)**
- Frontend: **Next.js / React**, ca PWA.
- Backend: **NestJS** (alternativă: Laravel), API REST.
- Bază de date: **PostgreSQL + PostGIS**.
- Fișiere: stocare compatibilă **S3** în UE, cu redimensionare și eliminare EXIF.
- Hărți: **Leaflet + OpenStreetMap** ca bibliotecă. **Atenție:** serverele publice gratuite de tile-uri OSM nu sunt potrivite pentru producție (politică de utilizare restrictivă). Pentru producție, un furnizor de tile-uri sau găzduire proprie. Aceeași verificare pentru geocodare.
- Autentificare: personalul cu parolă sigură și **2FA**; cetățenii prin cod pe email sau SMS.
- Joburi în fundal: alerte de termen, trimitere notificări, ștergere după retenție, blurare poze.
- Notificări: email tranzacțional (configurare SPF, DKIM, DMARC pe domeniu) și furnizor de SMS cu acoperire bună în România.

## 9. Infrastructură

- **Medii separate:** local (dezvoltare), staging (test, date fictive, adresă proprie), producție. Nu se testează pe producție.
- **Hosting:** în UE. Două drumuri: VPS sau server dedicat cu Docker Compose (ieftin, suficient pentru pilot, dar cu responsabilitate operațională) sau cloud gestionat într-o regiune UE (mai scump, mai puțină muncă operațională, mai ușor de scalat). **DESCHIS.**
- Obligatoriu indiferent de variantă: domeniu și DNS (ideal subdomeniu al instituției, de ex. `sesizari.[primarie].ro`), HTTPS (Let's Encrypt), reverse proxy (Caddy sau Nginx), **backup zilnic automat păstrat în altă locație și testat prin restaurare reală**, monitorizare și alerte (server căzut, disc plin, erori, certificat care expiră), **CI/CD** (ex. GitHub Actions) cu teste automate și deploy repetabil, gestionarea secretelor în afara codului, protecție de bază anti-DDoS și rate limiting.
- **Pilot minim:** un singur server în UE cu aplicația, baza de date și proxy în Docker Compose; stocare de obiecte separată pentru poze și backup-uri; furnizor de email și unul de SMS; monitorizare simplă; backup zilnic testat; domeniu al instituției, HTTPS, documente GDPR semnate. Când apar mai mulți clienți, baza de date se mută pe un serviciu gestionat.
- Costurile exacte (server, SMS, hărți) nu au fost calculate. Se cer oferte actuale înainte de buget.

## 10. Plan de construcție (felii verticale, nu pe straturi)

Se construiește o funcție completă de la cap la cap, apoi următoarea, nu tot backend-ul întâi.

- **Pasul 0 – fundația (câteva zile):** repository, baza de date cu schema de bază, autentificare, roluri, `institution_id` peste tot, CI cu teste automate, componente de design comune.
- **Pasul 1 – prima felie:** cetățeanul trimite o sesizare (formular + poză + locație) → API → baza de date → operatorul o vede într-o listă.
- **Pasul 2 – ciclul de viață:** validare, alocare, schimbare de status; email către cetățean; pagina de urmărire; istoric.
- **Pasul 3 – termene și teren:** SLA și alerte de termen; vederea pe telefon pentru executanți; poza „după".
- **Pasul 4 – administrare:** categorii, departamente, utilizatori, șabloane, dashboard.
- **Pasul 5 – pregătit de vânzare:** hartă publică, detectare duplicate, rapoarte exportabile, branding pe instituție, jurnal de audit, apoi super-admin.

Orientativ: aproximativ 8–10 săptămâni pentru MVP cu o echipă mică.

**Mai târziu:** integrare cu registratura electronică, chatbot de raportare (WhatsApp/Telegram), clasificare automată a categoriei din poză cu AI, aplicație nativă, integrare ghiseul.ro, semnătură electronică.

## 11. Direcția de design UI

Au fost făcute **trei ecrane de referință** într-un canvas de design din Claude (link: https://claude.ai/artifact/USeikz8gzca79uDzwcw8CE). Claude Code nu poate presupune că le vede: proprietarul trebuie să exporte ecranele (imagini sau PDF) în `docs/design/` și/sau să furnizeze codul lor. Ce s-a stabilit:

**Principii**
- Cetățeanul: un singur ecran cu 3 pași numerotați (poză, locație, categorie), fără wizard și fără cont obligatoriu; butoane mari (minimum 44–56 px); categorii cu exemple („Gropi, trotuare"); statusul în cuvinte simple, pe pași, nu coduri interne; mesajul primăriei vizibil.
- Operatorul: densitate mai mare (tabel, filtre rapide), acțiunile principale mereu în același loc; sistemul sugerează (departament, duplicate), omul confirmă; termenele depășite se văd imediat.
- Accesibilitate: contrast bun, etichete pe câmpuri, butoane reale, nu doar culoare pentru semnificație.

**Ecranele făcute**
1. **Cetățean – Sesizare nouă** (390×844): antet cu înapoi, secțiunea 1 Poză (butoane „Fotografiază" și „Din galerie"), secțiunea 2 Locație (hartă mică cu pin, adresă, „Schimbă"), secțiunea 3 Categorie (grilă 2 coloane: Drumuri, Iluminat, Salubritate, Spații verzi, Câini fără stăpân, Altele), câmp opțional de detalii, buton fix jos „Trimite sesizarea" și nota „Nu e nevoie de cont".
2. **Cetățean – Urmărire sesizare**: card rezumat (poză, titlu, adresă, status), cronologie verticală (Primită, Validată de operator, Trimisă la departament, În lucru, Rezolvată), mesaj de la primărie cu termenul legal, butoane „Adaugă un detaliu" și „Distribuie".
3. **Operator – Panou**: meniu lateral (Sesizări, Hartă, Departamente, Rapoarte, Setări), 4 indicatori (noi azi, în lucru, termen depășit, timp mediu de rezolvare), tabel de sesizări cu filtre rapide, panou de detalii cu poză și hartă, alertă de posibil duplicat cu „Îmbină sesizările", selector de departament, „Validează și alocă", „Răspuns-șablon", „Respinge cu motiv". Cifrele din mockup sunt **date de exemplu**.

**Token-uri vizuale (folosite în mockup-uri; culoarea principală depinde de numele ales)**
- Font: **Figtree** (diacritice românești corecte).
- Culoare de acțiune: `#1F4FD8`; text principal `#12202F`; fundal `#F4F6F8`; bordură `#D5DCE4`; text secundar `#4A5A6B`; card `#FFFFFF`.
- Culori de status (fundal / text): Nouă `#E3EBFF` / `#1736A8`; Validată `#DCEFEA` / `#0B4F44`; Alocată `#EDE5FA` / `#43237F`; În lucru `#FFF1D6` / `#7A4A00`; Depășit `#FDE4E1` / `#8F1D12`; pas finalizat în cronologie `#0B6B5D`.
- Raze: carduri 16–18 px, butoane 12–16 px. Stil general: curat, instituțional dar prietenos, fără decor inutil.
- Culorile și numele aplicației trebuie să fie **configurabile** (branding pe instituție și posibila schimbare a numelui produsului). Nu hardcoda numele în cod.

## 12. Idei de produse analizate (pentru extindere ulterioară)

Ordonate după șansele comerciale (cerință legală sau presiune clară, finanțări disponibile, durere măsurabilă):

- Nivel 1: sesizări cetățenești (ales), înscrieri online la creșe și grădinițe, registratură electronică cu termene și semnătură electronică, programări online plus coadă la ghișeu, depunere online de cereri și dosare, plata online a taxelor locale, petiții și Legea 544, digitalizare arhivă cu OCR.
- Nivel 2: management cazuri sociale, portal de transparență și open data, transmitere și arhivare ședințe de consiliu, consultări publice, buget participativ, alerte de urgență pe zonă, parcări, colectare deșeuri, rezervare săli și terenuri, comunicare școală-părinți.
- Nivel 3: evidența patrimoniului, intervenții și mentenanță, spații verzi, inspecții și control, cimitire, registru agricol electronic, cadastru, evenimente și autorizări, voluntariat, chatbot AI.
- Strategie: vândut ca **pachet** („portal al cetățeanului"), abonament anual pe instituție (pe trepte, în funcție de populație), pilot de 3–6 luni la o primărie mijlocie în schimbul unui studiu de caz, urmărirea finanțărilor (PNRR și programe de digitalizare), integrări obligatorii (ghiseul.ro, semnătură electronică, sisteme de contabilitate).

## 13. Piața și concurența (observații)

În România există deja aplicații de sesizări, de exemplu SmartAlert (Alba Iulia), City Health, City Report, București.help, aplicațiile primăriilor de sector (ex. eSector 6) și altele cu nume funcționale („Sesizări [oraș]", MyCluj). Numele produsului trebuie să nu semene cu ele (evită „City", „Smart", „Alert" și nume de orașe). În zona englezească, produse cunoscute: SeeClickFix, MyCivic. Riscul principal al proiectului nu este tehnic, ci **adopția internă** din instituții: instruire și un responsabil numit în instituție contează mai mult decât orice funcție.

## 14. Numele produsului – DESCHIS (nu s-a ales încă)

Numele nu e decis. Folosește un **nume de lucru configurabil** (de exemplu variabilă de configurare) și nu îl codifica în aplicație. Rezultatele verificărilor făcute pe web (care arată doar conflicte vizibile, nu disponibilitatea reală a domeniilor sau mărcilor):

- **Eliminate** (folosite deja în domeniu sau prea apropiate de alte produse): Civio, Urbio, Rezolvo, Raporto, Fixo, Vizor, Sezam (supermarket Sezamo), Townly, Hereby, Spotly.
- **Fără conflict vizibil**: Sesizo, Semnalo, Obsero (similar cu Observo AI), Zare (sună ca „Zara"), Văzut, Gata, Sezi, Strig, Ecou, Pasă, Rost, Fanal (similar cu Fanalert), Heard, Nudge.
- Pentru primele variante au fost făcute schițe vizuale în canvas: **Sesizo, Semnalo, Obsero, Zare, Văzut, Gata, Sezi**.
- Opinia asistentului: Sesizo (cel mai coerent cu designul actual și instituțional), Zare și Văzut (cele mai bune ca brand), Gata (cel mai simpatic, dar generic).
- Înainte de branding: verificare domeniu `.ro` (și `.com`), căutare marcă la **OSIM** și în **TMview (EUIPO)**, opinie de la un specialist în proprietate intelectuală.

## 15. Reguli de lucru pentru Claude Code

1. **Începe cu Pasul 0**, apoi felii verticale. Înainte de fiecare pas, propune un plan scurt și așteaptă confirmarea.
2. **Commit-uri mici**, unul per funcție, cu mesaje clare. Repository git de la început.
3. **Teste pentru fiecare funcție**, în special izolarea între tenanți, permisiunile pe roluri și tranzițiile de status. CI rulează testele la fiecare modificare.
4. **Nicio comandă destructivă** (ștergere de fișiere, resetare git, drop de tabele) fără aprobare explicită.
5. **Nu atinge producția** și nu cere chei sau parole reale. Folosește mediu local și **date fictive**. Secretele rămân în afara codului (fișiere `.env` neurmărite de git, cu un `.env.example`).
6. **Nu pune date reale ale cetățenilor** în dezvoltare.
7. Menține un fișier `docs/plan.md` cu pașii și bife. „Marcat ca gata" înseamnă **testat**, nu doar scris.
8. Tratează cu atenție sporită: autentificare, permisiuni, upload de fișiere, date personale, retenție, jurnal de audit.
9. Interfața publică trebuie să respecte WCAG. Textele interfeței sunt în **română** (cu diacritice corecte); pregătește structura pentru traduceri ulterioare.
10. Când apare o decizie nespecificată, **întreabă** în loc să presupui, mai ales pentru aspecte legale, hosting și servicii externe.

## 16. Decizii deschise (de clarificat cu proprietarul)

- Numele produsului.
- Confirmarea stack-ului (Next.js + NestJS + PostgreSQL/PostGIS propus).
- Instituția-pilot și persoana responsabilă din instituție, precum și DPO-ul acesteia.
- Furnizorul de hosting (VPS cu Docker Compose sau cloud gestionat) și regiunea.
- Furnizorii de SMS, email, hărți (tile-uri) și geocodare.
- Dacă cetățenii pot avea conturi sau doar verificare per sesizare (la MVP: fără cont obligatoriu).
- Planul de preț și structura contractuală (persoană împuternicită sau operator asociat).
- Data țintă a pilotului.

## 17. Primul pas recomandat

1. Creează structura monorepo și fișierele `CLAUDE.md` (reguli scurte, extrase din secțiunea 15) și `docs/` (acest document, design, plan).
2. Cere confirmarea stack-ului și a numelui de lucru.
3. Execută **Pasul 0** (fundația) și arată rezultatul înainte de Pasul 1.
