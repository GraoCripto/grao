#!/bin/sh
# Mineração pela placa de vídeo e com a aba escondida na página Minerar, com servidor e anvil locais. Nada encosta na rede real.
set -e
cd "$(dirname "$0")/.."
RPC=http://127.0.0.1:8551; PORTA=3092
docker rm -f anvil-gpu grao-teste-gpu >/dev/null 2>&1 || true
docker run -d --name anvil-gpu --network host ghcr.io/foundry-rs/foundry:stable "anvil --port 8551 --block-time 2 --silent" >/dev/null
trap 'docker rm -f anvil-gpu grao-teste-gpu >/dev/null 2>&1' EXIT
DIR=testes/dados/gpu-$(date +%s); mkdir -p "$DIR"
INICIO=$(( ( $(date +%s) / 60 - 5 ) * 60 ))
docker run --rm --memory 700m -v "$PWD":/w -w /w node:20 node scripts/montar.mjs >/dev/null 2>&1
sleep 2
docker run -d --name grao-teste-gpu --network host -v "$PWD":/w -w /w/servidor \
  -e BANCO=/w/$DIR/grao.db -e INICIO=$INICIO -e SEGREDO=teste-gpu -e PORTA=$PORTA -e RPC_URL=$RPC -e CHAIN_ID=31337 \
  -e MERCADO=desligado -e SITE_DIR=/w/site node:20 node src/index.js >/dev/null
sleep 3
docker run --rm --network host --shm-size=1g -v "$PWD":/w -w /w/testes -e SITE=http://localhost:$PORTA mcr.microsoft.com/playwright:v1.62.1-jammy sh -c "node gpu-tela.mjs && node fundo-tela.mjs" || { docker logs grao-teste-gpu 2>&1 | tail; exit 1; }
echo "gpu: tudo ok"
