#!/bin/sh
# (Re)cria o container do servidor de conferência a partir de servidor/.env.
# Isolado (auditoria A4, 05/12/2026): roda sem root (uid 64010), sistema de arquivos só leitura e
# só enxerga o que precisa: o código (só leitura) e servidor/dados (banco e registros). Não vê
# chaves/, o .env (as variáveis entram pelo --env-file), o contrato nem o site.
set -e
cd "$(dirname "$0")/.."
UID_GRAO=64010
chown -R $UID_GRAO:$UID_GRAO servidor/dados
docker rm -f grao-servidor >/dev/null 2>&1 || true
docker run -d --name grao-servidor --restart unless-stopped --network host --memory 250m --cpus 1 \
  --user $UID_GRAO:$UID_GRAO --read-only --tmpfs /tmp:size=16m --cap-drop ALL \
  --security-opt no-new-privileges --pids-limit 200 \
  -e HOME=/tmp -e NODE_OPTIONS=--dns-result-order=ipv4first --env-file servidor/.env \
  -v "$PWD/servidor/src":/w/servidor/src:ro \
  -v "$PWD/servidor/package.json":/w/servidor/package.json:ro \
  -v "$PWD/servidor/node_modules":/w/servidor/node_modules:ro \
  -v "$PWD/node_modules":/w/node_modules:ro \
  -v "$PWD/comum":/w/comum:ro \
  -v "$PWD/servidor/dados":/w/servidor/dados \
  -w /w/servidor node:20 node src/index.js >/dev/null
sleep 3
docker logs grao-servidor 2>&1 | tail -3
