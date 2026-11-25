# Întrebări pentru jurist / DPO

Lista adună tot ce trebuie confirmat juridic înainte de pilot și de publicarea site-ului de prezentare.
Bifăm doar după un răspuns scris.

## Site-ul de prezentare (sesizo.ro / sesizo.com)

- [ ] **Legea 365/2002, art. 5.** Site-ul doar prezintă produsul și are un formular de contact, fără vânzare online.
      Trebuie afișate denumirea, sediul, nr. Reg. Com. și codul fiscal? Dacă da, ajunge o pagină separată
      „Informații legale”, cu link din subsol? Proprietarul preferă să nu le pună pe prima pagină.
- [ ] **GDPR art. 13, formularul „Cere o demonstrație”.** Formularul strânge nume, funcție, instituție, email,
      telefon (opțional) și mesaj (opțional). Întrebări:
  - Textul politicii de confidențialitate: operatorul este firma; scopul este răspunsul la cerere și oferta;
    temeiul propus este art. 6(1)(b), adică pași înainte de un contract, sau art. 6(1)(f), interesul legitim.
  - Cât păstrăm cererile? Propunere: 12 luni dacă nu se încheie un contract.
  - Bifa de acord e necesară sau ajunge informarea (bifa nu e temeiul juridic, dacă temeiul e 6(1)(b) sau (f))?
  - Furnizorul de email care trimite cererile către noi e persoană împuternicită: contract (DPA) și server în UE.
- [ ] Site fără cookie-uri și fără statistici de vizitare: confirmare că nu e nevoie de banner de cookie-uri.
      Dacă adăugăm ulterior statistici, alegem unele fără cookie-uri.

## Platforma (pentru pilot)

- [ ] Textul paginii publice „Date personale” a fiecărei instituții (informare GDPR art. 13). Acum e un model.
- [ ] Rolurile: instituția e operator, firma e persoană împuternicită (art. 28). Avem nevoie de modelul de contract (DPA).
- [ ] Temeiul pentru datele cetățenilor: art. 6(1)(e), sarcină de interes public, plus OG 27/2002 (petiții).
- [ ] Păstrarea emailurilor cetățenilor după închiderea sesizării: implicit 2 ani, configurabil între 6 luni și 5 ani.
- [ ] Adresele IP ale personalului din jurnalul de audit: cât le păstrăm (jurnalul nu se poate modifica)?
- [ ] Poza „după” a echipei din teren pe pagina publică: e ok dacă nu apar persoane sau numere de mașini?
- [ ] Termenul legal de răspuns (30 de zile, OG 27/2002): confirmare pentru sesizările din platformă.
- [ ] **Petiții anonime (OG 27/2002, art. 7):** petițiile fără datele de identificare ale petentului nu se iau
      în considerare. Platforma cere doar un email confirmat (fără nume și adresă). E sesizarea o petiție validă,
      cu termen de 30 de zile? Dacă nu: cerem nume (și adresă?) sau o tratăm ca „sesizare”, nu ca petiție?
- [ ] **Arhivare (Legea 16/1996 a Arhivelor Naționale):** petițiile intră în nomenclatorul arhivistic al instituției,
      cu termene de păstrare (ani). Cum se împacă asta cu ștergerea emailurilor după 2 ani și cu cererile de ștergere
      GDPR? Ce trebuie să predea platforma la arhivare (export, format)?
- [ ] **Accesibilitate (OUG 112/2018):** site-urile instituțiilor publice trebuie să publice o declarație de
      accesibilitate. Portalul instituției de pe platformă are nevoie de una? Cine o semnează?
- [ ] **Locul datelor (găzduire, vezi `docs/hosting-comparatie.md`):** ajunge ca serverele să fie în UE, la un
      furnizor european (de exemplu Germania sau Franța), sau primăriile au nevoie ca datele să stea în România?
      Contează că firma-mamă a furnizorului e europeană (fără CLOUD Act american)? Poate o primărie să ceară
      găzduirea în Cloudul Privat Guvernamental (OUG 89/2022)?
- [ ] **Securitate cibernetică (NIS2, OUG 155/2024):** dacă instituția e entitate esențială/importantă, ce cerințe ne
      revin ca furnizor (incidente, audit, clauze în contract)?
- [ ] **Conținutul trimis de cetățeni:** descrieri jignitoare, acuzații la adresa unor persoane, poze cu oameni sau
      numere de mașini. Cine răspunde? Avem nevoie de termeni de utilizare pentru cetățeni și de reguli de moderare?
- [ ] Copii: există o vârstă minimă pentru a trimite o sesizare (consimțământ GDPR – nu se aplică dacă temeiul
      e interesul public, dar de confirmat)?

## Contul de cetățean (adăugat 5 nov. 2026)

- [ ] **Cine e operatorul datelor contului?** Contul (nume, email, parolă, puncte, istoric la mai multe primării)
      e oferit de platformă, nu de o primărie. Suntem operator pentru aceste date (iar pentru sesizări rămânem
      persoană împuternicită a primăriei)? Ce temei legal: executarea unui contract (art. 6(1)(b))?
- [ ] **Informarea:** textul scurt din formularul de cont ajunge, sau trebuie o politică de confidențialitate
      separată pentru conturi (pe site)?
- [ ] **Păstrarea:** contul se șterge automat după 2 ani fără intrare (cu email de avertizare cu o lună înainte),
      iar cele neconfirmate după 7 zile. E potrivit?
- [ ] **Punctele și nivelurile:** sunt „profilare” în sensul GDPR? (Se calculează doar din pașii sesizărilor
      omului, nu se publică, primăriile nu le văd.)
- [ ] **Cardul de story:** omul distribuie singur o imagine cu nivelul și cifrele lui (fără adrese sau poze). E nevoie
      de vreo mențiune?
- [ ] **Termeni de utilizare** pentru conturi (vârsta minimă, conduita, suspendarea conturilor abuzive).

## Contractul cu instituția

- [ ] Cum pot cumpăra instituțiile: achiziție directă (praguri), catalog SEAP/SICAP, abonament anual vs. licență.
- [ ] Clauze: disponibilitate (SLA), limitarea răspunderii, lista sub-împuterniciților (găzduire, email, hărți),
      găzduire în UE, ce se întâmplă cu datele la încetarea contractului (export complet, apoi ștergere, cu termen).
- [ ] Proprietatea datelor: datele sunt ale instituției; noi le folosim doar pentru serviciu. Cifrele agregate
      (fără date personale) pe site-ul nostru – doar cu acordul scris al instituției.

## Marca

- [ ] Verificarea mărcii „Sesizo” (OSIM, TMview) și înregistrarea ei (clasele 9, 42 – software, servicii SaaS),
      înainte de logo și materiale tipărite. De obicei o face un consilier în proprietate industrială, nu juristul.

## Programări online (12 nov.)

- Pentru programări păstrăm doar nume, email, telefon (opțional), nota cetățeanului și mesajul primăriei. Le ștergem automat la un număr de zile după data programării, ales de fiecare primărie (implicit 90; între 30 și 365). Sunt potrivite aceste valori?
- La cererea de ștergere a unui cetățean, programările lui viitoare se anulează (fără email nu mai putem anunța nimic). E în regulă așa?
- Ce text trebuie să conțină informarea de pe pagina de programare (acum: scopul, perioada de păstrare și linkul către pagina „Date personale”)?
- (16 nov.) Funcționarul poate face programarea pentru cineva care sună sau vine la ghișeu, doar cu nume și telefon. Trebuie informat cetățeanul (și cum: verbal, afiș la ghișeu)?
- (16 nov.) Lista de așteptare („anunță-mă dacă se eliberează o oră”): păstrăm doar emailul, cel mult 30 de zile, cu confirmare din email și link de renunțare; după un singur email de anunț, se șterge. Ajunge informarea de pe pagină?
- (16 nov.) Lista zilei se poate tipări (nume, telefon, notă). Pe foaie scrie să fie păstrată la ghișeu și distrusă la sfârșitul zilei. E suficient?

## Serviciul de email (12 nov.)

- Emailurile către cetățeni și personal (confirmări, reamintiri, linkuri de intrare) vor pleca prin Brevo (Franța). Ce trebuie verificat în acordul de prelucrare a datelor (DPA) cu Brevo și cum trebuie menționat Brevo în informarea „Date personale” (la destinatari)?

## Numele în sesizare (24 nov.)

- Formularul are acum un câmp opțional „Numele și prenumele”. Îl vede doar personalul primăriei, nu apare public și se șterge odată cu emailul (la cerere, la respingerea celor neconfirmate și după perioada de păstrare). Pagina „Date personale” a fost actualizată. E corect formulată informarea?
- OG 27/2002 spune că petițiile anonime sau fără date de identificare nu se iau în considerare. Ce înseamnă asta pentru sesizările fără nume (doar cu email confirmat)? Trebuie ca numele (sau și adresa poștală) să devină obligatoriu, sau e de ajuns emailul confirmat?
- Pe viitor, identificarea prin ROeID (identitatea electronică a statului) ar putea înlocui numele scris de mână. Merită urmărită pentru sesizările cu caracter de petiție?

## Sesizări primite la telefon sau la ghișeu (25 nov.)

- Funcționarul poate introduce în platformă o sesizare primită la telefon, la ghișeu, pe hârtie sau pe email, cu numele, telefonul și emailul cetățeanului (toate opționale). Sesizarea primește pe loc număr și termen. Cum trebuie informat cetățeanul despre prelucrarea datelor: un text scurt citit la telefon, un afiș la ghișeu, o mențiune pe dovada de înregistrare tipărită? Ne puteți da formularea?
- Dacă cetățeanul dă un email, primește automat emailurile despre sesizare (fără să confirme adresa, pentru că a dat-o funcționarului). E în regulă, sau trebuie confirmată și această adresă?
- Telefonul se păstrează și se șterge ca emailul (la cerere și după perioada de păstrare). Cererile de date personale se pot face acum și după telefon. Ce verificare de identitate e potrivită la o astfel de cerere (de ex. sunăm înapoi la acel număr)?
