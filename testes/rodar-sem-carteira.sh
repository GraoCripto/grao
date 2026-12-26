#!/bin/sh
# Roda testes/sem-carteira-tela.mjs contra um servidor local com banco novo (montar o site antes: scripts/montar.mjs).
set -e
cd "$(dirname "$0")/.."
DIR=testes/dados/sem-carteira-$(date +%s); mkdir -p "$DIR"; PORTA=3075
trap 'docker rm -f grao-teste-sc >/dev/null 2>&1' EXIT
docker run -d --name grao-teste-sc --network host -v "$PWD":/w -w /w/servidor -e BANCO=/w/$DIR/grao.db -e INICIO=$(( ($(date +%s) / 60 - 60) * 60 )) \
  -e SEGREDO=teste -e DIFIC_MIN=8 -e PORTA=$PORTA -e SITE_DIR=/w/site -e MERCADO=desligado node:20 node src/index.js >/dev/null
sleep 3
docker run --rm --network host --shm-size=512m -v "$PWD":/w -v "${SHOTS:-/tmp}":/s -w /w/testes -e API=http://127.0.0.1:$PORTA mcr.microsoft.com/playwright:v1.62.1-jammy node sem-carteira-tela.mjs
