#!/bin/sh
# Comunidade de ponta a ponta: servidor e banco novos, carteiras de teste, sem rede e sem banco real.
set -e
cd "$(dirname "$0")/.."
PORTA=3095; NTFY_PORTA=3096
DIR=testes/dados/comunidade-$(date +%s); mkdir -p "$DIR"
trap 'docker rm -f grao-teste-com grao-teste-com-ntfy >/dev/null 2>&1' EXIT
docker run --rm --memory 700m -v "$PWD":/w -w /w node:20 node scripts/montar.mjs >/dev/null 2>&1
INICIO=$(( ( $(date +%s) / 60 - 3000 ) * 60 ))
COMUM="-e BANCO=/w/$DIR/grao.db -e INICIO=$INICIO -e SEGREDO=teste-comunidade -e MERCADO=desligado -e CRIADOR=$(docker run --rm -v "$PWD":/w -w /w node:20 node -e "import('./servidor/node_modules/viem/_esm/accounts/index.js').then(v=>console.log(v.privateKeyToAccount('0x'+'99'.repeat(32)).address))")"
docker run --rm -v "$PWD":/w -w /w $COMUM node:20 node testes/comunidade-preparar.mjs
docker rm -f grao-teste-com-ntfy >/dev/null 2>&1 || true
docker run -d --name grao-teste-com-ntfy --network host -v "$PWD/$DIR":/d node:20 node -e "require('http').createServer((q,r)=>{let b='';q.on('data',c=>b+=c);q.on('end',()=>{require('fs').appendFileSync('/d/ntfy.jsonl',JSON.stringify({corpo:b,titulo:q.headers.title,acoes:q.headers.actions})+'\n');r.end('ok')})}).listen($NTFY_PORTA,'127.0.0.1')" >/dev/null
subir() {
  docker rm -f grao-teste-com >/dev/null 2>&1 || true
  docker run -d --name grao-teste-com --network host -v "$PWD":/w -w /w/servidor $COMUM -e PORTA=$PORTA -e SITE_DIR=/w/site \
    -e LIMITE_POR_MINUTO=100000 -e NTFY=http://127.0.0.1:$NTFY_PORTA -e SITE_URL=http://127.0.0.1:$PORTA "$@" node:20 node src/index.js >/dev/null
  sleep 3
}
T="-e API=http://127.0.0.1:$PORTA -e NTFY_ARQ=/w/$DIR/ntfy.jsonl"
subir -e COMUNIDADE_INTERVALO_S=2
docker run --rm --network host -v "$PWD":/w -w /w $T node:20 node testes/comunidade-api.mjs || { docker logs grao-teste-com 2>&1 | tail -20; exit 1; }
subir -e COMUNIDADE_INTERVALO_S=0 -e COMUNIDADE_TOPICOS_DIA=100
docker run --rm --network host -v "$PWD":/w -v "${SHOTS:-/tmp}":/s -w /w/testes $T mcr.microsoft.com/playwright:v1.62.1-jammy node comunidade-tela.mjs || { docker logs grao-teste-com 2>&1 | tail -20; exit 1; }
docker logs grao-teste-com 2>&1 | grep -iE "error|erro " | head -5 || true
echo "comunidade: tudo ok"
