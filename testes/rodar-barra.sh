#!/bin/sh
# Mineração continuando enquanto a pessoa passeia pelo site (barrinha), com servidor e anvil locais. Nada encosta na rede real.
set -e
cd "$(dirname "$0")/.."
RPC=http://127.0.0.1:8553; PORTA=3094
docker rm -f anvil-barra grao-teste-barra >/dev/null 2>&1 || true
docker run -d --name anvil-barra --network host ghcr.io/foundry-rs/foundry:stable "anvil --port 8553 --block-time 2 --silent" >/dev/null
trap 'docker rm -f anvil-barra grao-teste-barra >/dev/null 2>&1' EXIT
DIR=testes/dados/barra-$(date +%s); mkdir -p "$DIR"
INICIO=$(( ( $(date +%s) / 60 - 5 ) * 60 ))
docker run --rm --memory 700m -v "$PWD":/w -w /w node:20 node scripts/montar.mjs >/dev/null 2>&1
sleep 2
docker run -d --name grao-teste-barra --network host -v "$PWD":/w -w /w/servidor \
  -e BANCO=/w/$DIR/grao.db -e INICIO=$INICIO -e SEGREDO=teste-barra -e PORTA=$PORTA -e RPC_URL=$RPC -e CHAIN_ID=31337 \
  -e MERCADO=desligado -e SITE_DIR=/w/site node:20 node src/index.js >/dev/null
sleep 3
docker run --rm --network host --shm-size=1g -v "$PWD":/w -w /w/testes -e SITE=http://localhost:$PORTA -v "${SHOTS:-/tmp}":/s mcr.microsoft.com/playwright:v1.62.1-jammy node barra-tela.mjs || { docker logs grao-teste-barra 2>&1 | tail; exit 1; }
echo "barra: tudo ok"
