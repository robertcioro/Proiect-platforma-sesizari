#!/usr/bin/env bash
# Folosit de GitHub (.github/workflows/deploy.yml): copiază fișierele de publicare pe server și
# rulează deploy.sh acolo. Cheia SSH stă doar în memoria acestei rulări (din GitHub Secrets).
# Variabile: HOST, SSH_KEY, KNOWN_HOSTS (opțional), VERSION, REGISTRY, TOKEN, ACTOR.
set -euo pipefail
: "${HOST:?Lipsește SERVER_HOST (Settings → Environments)}"
: "${SSH_KEY:?Lipsește SERVER_SSH_KEY (Settings → Environments)}"

mkdir -p ~/.ssh
chmod 700 ~/.ssh
printf '%s\n' "$SSH_KEY" >~/.ssh/deploy_key
chmod 600 ~/.ssh/deploy_key
trap 'rm -f ~/.ssh/deploy_key' EXIT
if [[ -n "${KNOWN_HOSTS:-}" ]]; then
  printf '%s\n' "$KNOWN_HOSTS" >~/.ssh/known_hosts
  CHECK=yes
else
  echo "::warning::SERVER_KNOWN_HOSTS lipsește: amprenta serverului se acceptă la prima conectare."
  CHECK=accept-new
fi
SSH=(ssh -i ~/.ssh/deploy_key -o StrictHostKeyChecking="$CHECK" -o BatchMode=yes "sesizo@$HOST")

# Doar fișierele de publicare (fără .env: setările și parolele rămân pe server).
tar -C deploy -cf - docker-compose.yml db-init systemd backup.sh restore-test.sh deploy.sh \
  notify.sh watch.sh harta.sh | "${SSH[@]}" "tar -C /opt/sesizo -xf -"

# Acces la pachete doar pe durata publicării (token temporar al acestei rulări).
"${SSH[@]}" "echo '$TOKEN' | docker login ghcr.io -u '$ACTOR' --password-stdin >/dev/null \
  && cd /opt/sesizo && bash deploy.sh '$VERSION' '$REGISTRY'; status=\$?; docker logout ghcr.io >/dev/null; exit \$status"
