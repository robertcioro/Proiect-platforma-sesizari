# Specificație: Programări online (ghișeu și audiențe)

Se citește împreună cu `CLAUDE.md` și `docs/plan.md`. Specificația inițială a proprietarului e mai jos, cu
**deciziile luate pe 11 noiembrie 2026** în locul punctelor „[DE CONFIRMAT]”. Modelul interactiv al paginilor:
https://claude.ai/artifact/2Y9r6GspNDHUZMthBnTqR5

## Decizii (11 nov. 2026)

| Întrebare                                      | Decizie                                                                                                          |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Numele funcției în Platformă → Funcții         | „Programări” (cheia în cod: `appointments`, ca celelalte funcții)                                                |
| Cât e ținută ora până la confirmarea din email | 30 de minute                                                                                                     |
| Ghișee per serviciu                            | Mai multe (capacitatea = numărul de ghișee); în pilot se poate folosi unul                                       |
| Reamintiri                                     | Pe email, de două ori: cu 24 de ore și cu 2 ore înainte; fără SMS                                                |
| Ce vede operatorul                             | Doar programările serviciilor din departamentul lui; adminul le vede pe toate                                    |
| Păstrarea datelor personale                    | Setată de fiecare primărie (Setări), cu o valoare implicită (propunere: 90 de zile); ⚖️ de confirmat cu juristul |
| Anti-spam                                      | ALTCHA (cel existent, pe serverul nostru), nu Turnstile; plus câmpul-capcană și limitele                         |
| Confirmarea prin link                          | Același mecanism ca la sesizări (link sigilat, pagină cu buton, POST)                                            |
| Returnările de email (bounce)                  | Se tratează când avem serviciul real de email (Brevo); local se simulează                                        |

## 1. Scop

Cetățeanul își alege ziua și ora pentru o vizită la un ghișeu sau pentru o audiență, fără cont, și primește
confirmare și reamintire pe email. Primăria își configurează serviciile și programul, vede calendarul zilei și știe
cine vine și pentru ce. Funcția este opțională pe instituție, pornită de proprietar din Platformă → Funcții
(implicit oprită). Modulul introduce și prima versiune a piesei comune „mesaje către cetățeni” (§6).

## 2. Concepte

- **Serviciu**: nume, descriere scurtă, durata în minute, ce trebuie adus (listă), departamentul, dacă cere
  aprobare (ex. audiențe), activ sau nu.
- **Ghișeu/birou**: nume, loc, program. Un serviciu are unul sau mai multe ghișee; capacitatea unui interval =
  numărul de ghișee ale serviciului libere atunci.
- **Program de lucru**: pe zile ale săptămânii și intervale, cu excepții pe dată (zi liberă, program scurtat,
  concediu al unui ghișeu). Sărbătorile se introduc manual de administrator.
- **Slot**: calculat de server la cerere (nu se stochează), verificat la rezervare.
- **Programare**: serviciu, ghișeu, interval, date de contact, notiță (opțional), status.

Statusuri: `pending_confirm`, `awaiting_approval`, `confirmed`, `cancelled_by_citizen`, `cancelled_by_staff`,
`completed`, `no_show`, `expired`.

## 3. Fluxul cetățeanului (portal public, fără cont)

Pagina `/<slug>/programari`: alege serviciul (cu „ce trebuie adus”), ziua și ora (zilele fără locuri apar
dezactivate), nume și email (obligatorii), telefon și notiță (opțional, cu avertizarea „Nu scrie date
sensibile”). „Programează-mă” ține ora 30 de minute (`pending_confirm`); emailul are butonul „Confirmă
programarea”. Fără confirmare la timp: `expired`. După confirmare: email cu data, ora, locul, ce trebuie adus,
fișier `.ics`, linkuri „Anulează” și „Reprogramează” (fără cont). Reamintiri cu 24 de ore și cu 2 ore înainte.
Servicii cu aprobare: după confirmarea emailului → `awaiting_approval`; personalul aprobă sau respinge (cu motiv),
iar ora rămâne ținută până la decizie.

## 4. Antispam și limite

ALTCHA + câmp-capcană + limite: 5 rezervări pe oră per adresă IP, cel mult 3 programări active per email, o
singură programare activă per serviciu și email. Peste limită: mesaj clar și telefonul primăriei, dacă e setat.

## 5. Personalul

Pagina **Programări** (doar cu funcția pornită): calendar pe zi și pe săptămână, filtre pe ghișeu și serviciu,
lista „Astăzi”. Acțiuni: a venit, nu s-a prezentat, finalizat, anulează, reprogramează (cu mesaj către cetățean),
aprobă/respinge. Blocarea manuală a unui interval și închiderea unei zile. Programările nu se șterg, doar se
anulează. Adminul configurează servicii, ghișee și program; operatorul gestionează programările serviciilor din
departamentul lui. Orice acțiune → `writeAudit` în aceeași tranzacție.

## 6. Piesa comună: mesaje către cetățeni

Construită pe sistemul de emailuri existent (Notifier, tabela `notifications`): șabloane pe tip de mesaj (texte
în fișierele de traduceri, cu variabile; adminul poate edita doar formula de adresare și datele de contact),
coadă cu reîncercări, fără dubluri (cheie de unicitate pe mesaj), stări (`queued`, `sent`, `bounced`, `failed`),
două categorii păstrate separat din prima zi (tranzacționale / informative), jurnal fără textul mesajului,
limită pe instituție pe oră cu alertă pentru admin. Programările folosesc doar mesaje tranzacționale.

## 7. Date personale și retenție

Doar nume, email, telefon (opțional), notiță. Ștergere/anonimizare după perioada aleasă de primărie, după data
programării. Exportul și ștergerea datelor unui cetățean acoperă și programările. Pagina afișează informarea
privind datele personale.

## 8. Rapoarte

Programări pe zi și pe serviciu, rata de neprezentare, timpul mediu până la prima zi liberă.

## 9. Ce NU intră

Plată online, tichete de coadă, videoconferință, sincronizare cu Google Calendar (doar `.ics`), SMS, alte limbi,
ghișeu comun cu alte module, dosarul generic.

## 10. Plan de implementare (felii verticale)

1. Schema (servicii, ghișee, program și excepții, programări), RLS, teste de izolare.
2. Configurarea în panou și calculul orelor libere (Europe/Bucharest, teste la schimbarea orei).
3. Mesaje către cetățeni (§6), cu transport de test și șablonul de confirmare.
4. Pagina publică: rezervare, ținerea orei, confirmare, expirare, anulare și reprogramare prin link, `.ics`,
   anti-spam.
5. Calendarul personalului și acțiunile, cu audit.
6. Reamintirile (24 h și 2 h), fiecare o singură dată.
7. Retenție, export și ștergere.
8. Rapoarte.
9. Funcția în Platformă → Funcții și în asistentul „Implementează primărie nouă”; texte în `messages/ro.json`.
10. Teste în browser: programare completă, expirare, anulare, reprogramare.

## 11. Teste obligatorii

Concurență (două persoane, aceeași oră: câștigă una, garantat de baza de date); orele corecte la schimbarea orei,
cu pauze și excepții; linkuri expirate, refolosite sau ale altei instituții nu dezvăluie nimic; reamintirile nu
pleacă de două ori și nu pleacă pentru programări anulate; izolarea între primării; funcția oprită = modulul nu
există; limitele anti-spam; pagina de confirmare accesibilă de la tastatură.
