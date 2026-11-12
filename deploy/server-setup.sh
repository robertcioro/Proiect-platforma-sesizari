#!/usr/bin/env bash
# Pregătește un server Hetzner NOU (Ubuntu 24.04) pentru platformă. Se rulează o singură dată,
# ca root, imediat după cumpărarea serverului:
#   curl -fsSL https://raw.githubusercontent.com/<cont>/<proiect>/main/deploy/server-setup.sh | bash -s -- proba
# (sau copiat pe server și rulat cu: bash server-setup.sh proba|real)
#
# Ce face:
# - utilizatorul „sesizo” (fără parolă, doar cu cheia SSH deja pusă la cumpărare);
# - intrarea ca root și cu parolă OPRITE; firewall: doar SSH, HTTP, HTTPS;
# - actualizări de securitate automate (cu repornire noaptea, la 04:30, dacă e nevoie);
# - fail2ban (blochează adresele care încearcă parole la SSH);
# - Docker (din depozitul oficial), cu jurnale limitate ca mărime;
# - fișierul de setări /opt/sesizo/.env cu parole și chei NOI, generate aici (nu pleacă nicăieri).
set -euo pipefail

ROLE="${1:-}"
if [[ "$ROLE" != "proba" && "$ROLE" != "real" ]]; then
  echo "Folosire: bash server-setup.sh proba|real" >&2
  exit 1
fi
if [[ $EUID -ne 0 ]]; then
  echo "Rulează ca root (imediat după cumpărarea serverului)." >&2
  exit 1
fi
if [[ ! -s /root/.ssh/authorized_keys ]]; then
  echo "Serverul nu are o cheie SSH: adaug-o la cumpărare, altfel ai rămâne fără acces." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
echo "== 1/7 Actualizări și programe de bază"
apt-get update -q
apt-get upgrade -yq
apt-get install -yq ca-certificates curl gnupg ufw fail2ban unattended-upgrades jq

echo "== 2/7 Utilizatorul sesizo (doar cu cheie SSH)"
if ! id sesizo >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" sesizo
fi
install -d -m 700 -o sesizo -g sesizo /home/sesizo/.ssh
install -m 600 -o sesizo -g sesizo /root/.ssh/authorized_keys /home/sesizo/.ssh/authorized_keys

echo "== 3/7 SSH: fără root, fără parole"
cat >/etc/ssh/sshd_config.d/90-sesizo.conf <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AllowUsers sesizo
MaxAuthTries 3
LoginGraceTime 30
X11Forwarding no
EOF
sshd -t
systemctl reload ssh

echo "== 4/7 Firewall și fail2ban"
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable
cat >/etc/fail2ban/jail.d/sshd.local <<'EOF'
[sshd]
enabled = true
maxretry = 5
findtime = 10m
bantime = 1h
EOF
systemctl enable --now fail2ban

echo "== 5/7 Actualizări de securitate automate"
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
cat >/etc/apt/apt.conf.d/52sesizo-reboot <<'EOF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:30";
EOF

echo "== 6/7 Docker (depozitul oficial)"
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
# shellcheck disable=SC1091
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \
https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  >/etc/apt/sources.list.d/docker.list
apt-get update -q
apt-get install -yq docker-ce docker-ce-cli containerd.io docker-compose-plugin
cat >/etc/docker/daemon.json <<'EOF'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "20m", "max-file": "5" },
  "live-restore": true
}
EOF
systemctl restart docker
usermod -aG docker sesizo
# Sarcinile programate ale platformei (copii, supraveghere) rulează ca utilizatorul sesizo.
loginctl enable-linger sesizo

# Memorie de rezervă (swap) de 2 GB, pentru vârfuri.
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi

echo "== 7/7 Folderul platformei și cheile ei"
install -d -m 750 -o sesizo -g sesizo /opt/sesizo
ENV_FILE=/opt/sesizo/.env
if [[ ! -f "$ENV_FILE" ]]; then
  umask 077
  cat >"$ENV_FILE" <<EOF
# Generat de server-setup.sh pe $(date -u +%Y-%m-%d) pentru serverul: $ROLE. NU se copiază în altă parte.
# Completează doar ce e marcat COMPLETEAZĂ (pașii sunt în deploy/README.md).
SESIZO_ROLE=$ROLE
SESIZO_VERSION=
SESIZO_REGISTRY=
PRODUCT_NAME=Sesizo
PRODUCT_BRAND=sesizo
PUBLIC_DOMAIN=COMPLETEAZĂ
STAFF_DOMAIN=COMPLETEAZĂ
SITE_DOMAIN=COMPLETEAZĂ
SITE_CONTACT_EMAIL=COMPLETEAZĂ
SITE_CONTACT_FORM=off
ACME_EMAIL=COMPLETEAZĂ
POSTGRES_PASSWORD=$(openssl rand -hex 32)
APP_DB_PASSWORD=$(openssl rand -hex 32)
TOTP_ENCRYPTION_KEY=$(openssl rand -base64 32)
BACKUP_PASSPHRASE=$(openssl rand -base64 48 | tr -d '\n')
# Cine primește alertele (platformă căzută, copie eșuată)
ALERT_EMAIL=COMPLETEAZĂ
# Spațiul de stocare din ALTĂ locație, pentru copii (ex. u123456@u123456.your-storagebox.de)
BACKUP_TARGET=COMPLETEAZĂ
# Brevo: Settings → SMTP & API → fila SMTP (verifică acolo serverul și portul)
SMTP_HOST=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=COMPLETEAZĂ
SMTP_PASSWORD=COMPLETEAZĂ
MAIL_FROM_ADDRESS=no-reply@sesizo.ro
EOF
  chown sesizo:sesizo "$ENV_FILE"
  chmod 600 "$ENV_FILE"
fi

# Cheia cu care serverul trimite copiile în spațiul de stocare (doar pentru asta).
if [[ ! -f /home/sesizo/.ssh/backup_key ]]; then
  sudo -u sesizo ssh-keygen -q -t ed25519 -N "" -C "sesizo-backup-$ROLE" -f /home/sesizo/.ssh/backup_key
fi

echo
echo "Cheia publică pentru spațiul de stocare (o adaugi acolo, vezi deploy/README.md):"
cat /home/sesizo/.ssh/backup_key.pub
echo
echo "Gata. De acum intri cu: ssh sesizo@<adresa-serverului>"
echo "IMPORTANT: păstrează în siguranță fraza BACKUP_PASSPHRASE din $ENV_FILE"
echo "(fără ea, copiile de siguranță nu se pot deschide). Pașii următori: deploy/README.md."
