#!/bin/sh
# Fazenda e Cápsula: API com relógio de mentira e banco novo. Sem rede e sem banco real.
set -e
cd "$(dirname "$0")/.."
PORTA=3097; DIR=testes/dados/fazenda-$(date +%s); mkdir -p "$DIR"
trap 'docker rm -f grao-teste-faz >/dev/null 2>&1' EXIT
INICIO=$(( ( $(date +%s) / 60 - 3000 ) * 60 ))
CRIADOR=$(docker run --rm -v "$PWD":/w -w /w node:20 node -e "import('./servidor/node_modules/viem/_esm/accounts/index.js').then(v=>console.log(v.privateKeyToAccount('0x'+'99'.repeat(32)).address))")
COMUM="-e BANCO=/w/$DIR/grao.db -e INICIO=$INICIO -e SEGREDO=teste-fazenda -e MERCADO=desligado -e CRIADOR=$CRIADOR -e HORA_TESTE_ARQ=/w/$DIR/hora"
docker run --rm -v "$PWD":/w -w /w $COMUM node:20 node testes/comunidade-preparar.mjs
docker run -d --name grao-teste-faz --network host -v "$PWD":/w -w /w/servidor $COMUM -e PORTA=$PORTA -e LIMITE_POR_MINUTO=100000 -e FAZENDA=ligada -e CAPSULA=ligada node:20 node src/index.js >/dev/null
sleep 3
docker run --rm --network host -v "$PWD":/w -w /w $COMUM -e API=http://127.0.0.1:$PORTA node:20 node testes/fazenda-api.mjs || { docker logs grao-teste-faz 2>&1 | tail -20; exit 1; }
