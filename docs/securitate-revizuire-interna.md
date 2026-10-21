# Revizuire internă de securitate (20 octombrie 2026)

Revizuire **defensivă**, făcută local (laptop, date fictive), înainte de testul de penetrare extern.
Nu înlocuiește acel test: e punctul de plecare pentru specialist.

## Ce s-a verificat și cum

| Zonă                                       | Cum                                                                 | Rezultat                                                                                                                                                                    |
| ------------------------------------------ | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interogări în baza de date (SQL injection) | căutare în tot codul după interogări construite din text            | nicio interogare din text liber; toate valorile sunt parametri (Drizzle)                                                                                                    |
| HTML inserat direct (XSS)                  | căutare `dangerouslySetInnerHTML`, `innerHTML`, ferestre de hartă   | un singur loc (fereastra de pe hartă), cu textele „curățate”; restul afișat de React (escapare automată); emailurile escapează textul                                       |
| Redirecționări                             | toate `redirect` / `router.push`                                    | doar spre adrese fixe din aplicație (fără „open redirect”)                                                                                                                  |
| Cod evaluat dinamic                        | `eval`, `new Function`                                              | niciunul                                                                                                                                                                    |
| Inventarul rutelor API                     | toate rutele, cu rolul cerut                                        | rutele administrative cer rolul potrivit; rutele publice sunt doar cele pentru cetățeni                                                                                     |
| Izolarea între instituții                  | RLS forțat pe toate tabelele + filtru în API + teste                | test-gardian pentru tabele noi și pentru funcțiile privilegiate; teste de izolare pe fiecare funcție                                                                        |
| Acces la fișiere                           | poze (personal, teren, cetățean), stemă                             | fiecare poză verificată pe sesizare + instituție; teren: doar lucrările proprii / ale echipei; chei de stocare cu formă fixă (fără „../”)                                   |
| Încărcări                                  | poze, stemă                                                         | verificare după conținut (nu după nume), re-codare fără metadate, limite de mărime și număr; SVG refuzat                                                                    |
| Autentificare                              | parole, 2FA, sesiuni                                                | argon2id; 2FA obligatoriu; blocare după 5 greșeli (inclusiv coduri 2FA); token nou după 2FA; sesiuni cu expirare și inactivitate; mesaje identice (fără a dezvălui conturi) |
| Secrete                                    | fișiere urmărite în Git                                             | niciun secret real; doar `.env.example` cu valori de dezvoltare                                                                                                             |
| Biblioteci                                 | `pnpm audit --prod` (și în CI)                                      | nicio problemă cunoscută în bibliotecile de producție                                                                                                                       |
| Scanare automată                           | OWASP ZAP (mod de bază, pasiv) pe portal și panou, în mod producție | **0 probleme grave**; avertismentele sunt mai jos                                                                                                                           |

## Probleme găsite și reparate

1. **Formulare fără JavaScript → date în adresa paginii** (găsit de ZAP). Dacă JavaScript nu se încărca,
   formularul de autentificare trimitea emailul și **parola în adresă** (istoric, jurnale). Reparat: toate
   formularele cu date personale folosesc `POST`; test nou în browser, cu JavaScript dezactivat.
2. **Datele demo în producție.** `pnpm db:seed` ar fi creat conturi cu o parolă cunoscută dacă era rulat pe
   server. Reparat: scriptul refuză să ruleze în producție.
3. **Antet `Cross-Origin-Resource-Policy`** lipsă (ZAP, risc mic). Adăugat (`same-origin`).

## Avertismente acceptate (cu motiv)

- **CSP `style-src 'unsafe-inline'`** (ZAP, mediu): culorile instituției și harta folosesc stiluri scrise direct
  în pagină. Stilurile nu pot rula cod; scripturile rămân strict controlate (nonce). Se poate elimina
  ulterior (culorile mutate în clase CSS), dacă specialistul o cere.
- **`Cross-Origin-Embedder-Policy`** lipsă (risc mic): l-ar bloca plăcile hărții de pe alt server.
- **„Atribute controlate de utilizator”** (informativ): filtrele hărții apar în formular; React le escapează.

## De rezolvat la instalarea pe server

- **Limite de cereri pentru citirile publice** (harta, căutarea în apropiere, pagina de urmărire): de pus în
  serverul din față (Caddy/Nginx), pe adresa reală a vizitatorului. În API ar bloca toți cetățenii deodată,
  pentru că paginile sunt generate de serverul Next.js.
- `TRUST_PROXY=true` în spatele serverului din față (altfel limitele văd o singură adresă).
- HTTPS obligatoriu; `COOKIE_SECURE` implicit în producție.
- Limitele de cereri și anti-spam-ul țin evidența în memorie: cu mai multe servere, stocare comună (Redis).

## Pentru testul de penetrare extern (propunere de arie)

- Autentificarea personalului: parolă + 2FA, blocare, „Am uitat parola”, invitații, sesiuni, modul suport
  (cookie `psid`), contul de super-admin.
- Izolarea între instituții (cont dintr-o primărie încearcă date din alta) și permisiunile pe roluri.
- Portalul public: formular cu poză, anti-spam (ALTCHA + cod pe email), linkurile de urmărire, susținerea.
- Încărcarea fișierelor și servirea lor.
- Notă de discutat: blocarea după 5 greșeli poate fi folosită de cineva ca să blocheze temporar contul altcuiva
  (compromis obișnuit; atenuat de limita pe adresă IP).
