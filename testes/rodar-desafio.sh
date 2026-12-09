#!/bin/sh
# Desafio com bloco da Base, num anvil local (blocos a cada 2 s, como a Base). Nada encosta na rede real.
set -e
cd "$(dirname "$0")/.."
RPC=http://127.0.0.1:8550; PORTA=3091
docker rm -f anvil-desafio grao-teste-desafio >/dev/null 2>&1 || true
docker run -d --name anvil-desafio --network host ghcr.io/foundry-rs/foundry:stable "anvil --port 8550 --block-time 2 --silent" >/dev/null
trap 'docker rm -f anvil-desafio grao-teste-desafio >/dev/null 2>&1' EXIT
DIR=testes/dados/desafio-$(date +%s); mkdir -p "$DIR"
AGORA=$(date +%s)
INICIO=$(( ( AGORA / 60 - 60 ) * 60 ))
DESDE=$(( (AGORA - INICIO) / 60 + 2 ))
SEG=segredo-de-teste-$(date +%s)
sleep 3
docker run -d --name grao-teste-desafio --network host -v "$PWD":/w -w /w/servidor \
  -e BANCO=/w/$DIR/grao.db -e INICIO=$INICIO -e SEGREDO=teste-desafio -e DIFIC_MIN=8 -e PORTA=$PORTA -e RPC_URL=$RPC -e CHAIN_ID=31337 \
  -e MERCADO=desligado -e DESAFIO_BASE_DESDE=$DESDE -e SEGREDO_DESAFIO=$SEG node:20 node src/index.js >/dev/null
sleep 3
VARS="-e API=http://127.0.0.1:$PORTA -e RPC_URL=$RPC -e SEGREDO_DESAFIO=$SEG -e DESDE=$DESDE -e INICIO=$INICIO"
docker run --rm --network host -v "$PWD":/w -w /w $VARS -e FASE=base node:20 node testes/desafio-base.mjs || { docker logs grao-teste-desafio 2>&1 | tail; exit 1; }
# as trapaças conhecidas continuam barradas com o desafio novo
docker run --rm --network host -v "$PWD":/w -w /w -e API=http://127.0.0.1:$PORTA node:20 node testes/trapacas.mjs 2>&1 | tail -3
docker stop anvil-desafio >/dev/null
docker run --rm --network host -v "$PWD":/w -w /w $VARS -e FASE=reserva node:20 node testes/desafio-base.mjs || { docker logs grao-teste-desafio 2>&1 | tail; exit 1; }
docker logs grao-teste-desafio 2>&1 | grep -i "reserva" | head -2
echo "desafio: tudo ok"
