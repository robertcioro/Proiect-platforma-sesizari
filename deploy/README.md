# Publicarea pe servere (Hetzner)

## Cum funcționează

```
GitHub (cod) ──CI trece──► pachete (ghcr.io) ──► server PROBĂ (automat; opțional)
                                            └──► server REAL (după „Approve” de la proprietar)
```

**La început: un singur server, cel real.** Proba se adaugă mai târziu (recomandat înainte de primul
client care plătește); până atunci, fiecare publicare cere oricum „Approve” și are revenire automată.

- Pe fiecare server rulează aceleași 6 piese, în containere:
  - **Caddy**: HTTPS automat și limite de cereri. E singura piesă deschisă spre internet.
  - **portalul** și **panoul**.
  - **API-ul**, accesibil doar din interior.
  - **baza de date**, fără acces la internet.
  - **migrările**, care rulează o dată la fiecare publicare.
- **Copii de siguranță:**
  - în fiecare noapte, la 03:15, criptate, într-un spațiu de stocare Hetzner din **altă locație**;
  - una în plus înaintea fiecărei publicări.
- **Proba de restaurare:** lunar, automat, pe o bază de date temporară.
- **Supraveghere:**
  - pe server, la fiecare 5 minute: platforma, copiile, discul, certificatul HTTPS;
  - din GitHub, din oră în oră.
  - Emailul vine doar când ceva se strică sau își revine.
- **Publicare fără oprire:** Caddy așteaptă până la 30 de secunde, cât repornește aplicația.
- **Revenire automată:** dacă versiunea nouă nu răspunde în 2 minute, serverul revine singur la
  versiunea de dinainte și trimite un email.
- **Parolele și cheile** stau doar pe server, în `/opt/sesizo/.env`, generate acolo, și în GitHub
  (Settings → Environments). Nu sunt în cod și nu le trimiți nimănui.

## Pașii tăi (o singură dată)

### 1. Cheia de publicare (pe laptop)

În Terminal, scrie:

```
ssh-keygen -t ed25519 -f ~/.ssh/sesizo_deploy -N "" -C sesizo-deploy
```

Partea publică o copiezi cu `cat ~/.ssh/sesizo_deploy.pub | pbcopy`. Cea privată
(`~/.ssh/sesizo_deploy`) nu o trimiți nimănui: ajunge doar în GitHub, la pasul 5.

### 2. Contul Hetzner

1. Pe [console.hetzner.com](https://console.hetzner.com) îți faci cont **pe firmă** (pentru
   factură) și activezi autentificarea în doi pași.
2. Creezi un proiect „Sesizo”.
3. Mergi la **Security → SSH Keys → Add SSH Key** și lipești partea publică de la pasul 1.

### 3. Serverele

Mergi la **Servers → Add Server**. Întâi doar serverul real; proba, mai târziu:

|          | Real (acum)                               | Probă (mai târziu)    |
| -------- | ----------------------------------------- | --------------------- |
| Location | Nuremberg sau Falkenstein (Germania)      | la fel                |
| Image    | Ubuntu 24.04                              | Ubuntu 24.04          |
| Type     | 4 vCPU, 8 GB (shared)                     | 2 vCPU, 4 GB (shared) |
| SSH key  | cheia de la pasul 1                       | la fel                |
| Firewall | nou, „sesizo”: TCP 22, 80, 443 și UDP 443 | același               |
| Backups  | da (a doua plasă de siguranță)            | nu                    |
| Name     | `sesizo`                                  | `sesizo-proba`        |

Notează adresa IP a serverului.

### 4. Spațiul pentru copii (în altă locație)

1. Mergi la **Storage Boxes → Create**, cu locația **Helsinki** (Finlanda), cea mai mică variantă.
2. La setări, activezi **SSH support**.
3. Cheia de adăugat o primești la pasul 6.

### 5. GitHub: mediile „proba” și „real”

Mergi la **Settings → Environments → New environment** și creezi `real` (iar `proba`, doar când
ai și serverul de probă). La **Environment secrets**:

- `SERVER_HOST`: adresa IP a serverului;
- `SERVER_SSH_KEY`: cheia privată, copiată cu `cat ~/.ssh/sesizo_deploy | pbcopy`.

Doar la **real**:

- bifezi **Required reviewers** și te alegi pe tine;
- la **Deployment branches** alegi doar `main`.

### 6. Pregătirea serverelor (din GitHub)

1. Mergi la **Actions → Pregătire server → Run workflow** și alegi `real`.
2. La final, rularea afișează:
   - un rând cu **amprenta serverului**: îl pui în secretul `SERVER_KNOWN_HOSTS` al mediului;
   - **cheia publică pentru copii**: o adaugi în Storage Box, la SSH keys.
3. Când ai și serverul de probă, repeți pentru `proba`.

### 7. Setările de pe server

Intri pe server:

```
ssh -i ~/.ssh/sesizo_deploy sesizo@<IP>
```

Apoi deschizi fișierul de setări:

```
nano /opt/sesizo/.env
```

Completezi doar rândurile marcate `COMPLETEAZĂ`:

- domeniile;
- `ACME_EMAIL` și `ALERT_EMAIL`: adresa ta;
- `BACKUP_TARGET`: utilizatorul Storage Box, de forma `u123456@u123456.your-storagebox.de`;
- utilizatorul și parola SMTP de la serviciul de email (Brevo, vezi mai jos).

Salvezi cu Ctrl+O, Enter, Ctrl+X.

#### Emailul prin Brevo

O singură dată, în contul Brevo (https://app.brevo.com):

1. **Domeniul:** Settings → Senders, domains & dedicated IPs → Domains → adaugi `sesizo.ro` și
   pui în DNS (la firma de la care ai cumpărat domeniul) înregistrările pe care ți le arată Brevo:
   codul Brevo, DKIM și DMARC. Apeși „Verify” până apar bife verzi.
2. **Expeditorul:** în aceeași pagină, la Senders, adaugi `no-reply@sesizo.ro`.
3. **Datele SMTP:** Settings → SMTP & API → fila **SMTP**:
   - serverul și portul: verifici că sunt cele din fișier (`SMTP_HOST`, `SMTP_PORT`);
   - **Login** → îl pui la `SMTP_USER`;
   - **Generate a new SMTP key** → cheia o pui la `SMTP_PASSWORD` (se vede o singură dată;
     **nu** folosi cheia API).
4. După ce pornește platforma, faci o probă: „Am uitat parola” pe contul tău. Emailul trebuie să
   ajungă în Inbox, nu în Spam. Dacă ajunge în Spam, verifici bifele de la pasul 1.

De întrebat juristul înainte de pilot: acordul de prelucrare a datelor (DPA) cu Brevo.

**Notează undeva sigur, offline, fraza `BACKUP_PASSPHRASE`.** Fără ea, copiile nu se pot deschide.

#### Harta

Harta României stă pe serverul nostru, ca un singur fișier de 1–2 GB, din datele OpenStreetMap.
Nu plătim pe afișare, iar locațiile cetățenilor nu ajung la altă firmă. O descarci o singură dată,
după primul pas de publicare (când există folderul `/opt/sesizo`):

```
cd /opt/sesizo && ./harta.sh
```

Durează câteva minute. Hărțile din portal și din panou o folosesc imediat. Datele se
actualizează rulând aceeași comandă din nou, de exemplu o dată la câteva luni. Harta veche
rămâne în folosință până se termină descărcarea celei noi.

### 8. Domeniile

La firma de domenii, pui câte un rând **A** spre IP-ul serverului. Propunere, de confirmat:

| Domeniu                                    | Server             |
| ------------------------------------------ | ------------------ |
| `sesizo.ro`, `panou.sesizo.ro`             | real               |
| `sesizo.com` (site-ul de prezentare)       | real               |
| `proba.sesizo.ro`, `panou.proba.sesizo.ro` | probă (mai târziu) |

### 9. Pornirea publicării

1. Mergi la **Settings → Secrets and variables → Actions → Variables** și adaugi:
   - `DEPLOY_ENABLED` = `true`;
   - `REAL_URL` = `https://sesizo.ro`;
   - doar când ai și serverul de probă: `PROBA_ENABLED` = `true` și `PROBA_URL` =
     `https://proba.sesizo.ro`.
2. Mergi la **Actions → Publicare → Run workflow**.
   - Proba (dacă există) se publică singură.
   - Pentru real, GitHub îți cere **Review deployments → Approve**.

### 10. Primul cont de proprietar, pe serverul real

```
ssh -i ~/.ssh/sesizo_deploy sesizo@<IP-real>
cd /opt/sesizo && docker compose --env-file .env exec api \
  node dist/scripts/create-super-admin.js --email adresa@firma.ro --name "Nume Prenume"
```

Deschizi linkul afișat, alegi parola, activezi 2FA și adaugi cheia de securitate.

## De zi cu zi

- **Publicare:** fiecare modificare trecută de CI ajunge singură pe probă (dacă există). Pe real
  ajunge după „Approve”.
- **Înapoi la o versiune anterioară:** mergi la **Actions → Publicare → Run workflow** și scrii codul
  versiunii (commit-ul).
- **Starea copiilor:** pe server, `systemctl --user list-timers` arată când rulează sarcinile.
- **Minute GitHub:** proiectul e privat, iar GitHub dă 2.000 de minute gratuite pe lună. CI-ul și
  publicarea consumă cam 25 de minute pe modificare, iar supravegherea orară cam 720 pe lună. La
  multe modificări pe zi, depășirea costă puțin (de ordinul câtorva dolari).

## Proba locală (pe laptop, în OrbStack)

```
cp deploy/.env.local.example deploy/.env.local
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.local.yml \
  --env-file deploy/.env.local up -d --build
```

Portalul e la https://portal.localhost, panoul la https://panou.localhost, iar emailurile la
http://127.0.0.1:8026. Certificatul e local, așa că browserul cere o confirmare.

Pentru hartă, descarci o zonă mică (Timișoara și Arad, aproximativ 12 MB):

```
./deploy/harta.sh 21.1,45.65,21.45,46.25
```
