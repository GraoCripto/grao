#!/bin/sh
# Carteira do navegador + taxa grátis (saque e envio sem taxa), de ponta a ponta num anvil local:
# contrato, banco e servidor novos, chaves de teste. Nada encosta na rede real nem no banco de produção.
set -e
cd "$(dirname "$0")/.."
RPC=http://127.0.0.1:8549; PORTA=3092
docker rm -f anvil-cart grao-teste-cart >/dev/null 2>&1 || true
docker run -d --name anvil-cart --network host ghcr.io/foundry-rs/foundry:stable "anvil --port 8549 --block-time 1 --silent" >/dev/null
trap 'docker rm -f anvil-cart grao-teste-cart >/dev/null 2>&1' EXIT
DIR=testes/dados/carteira-$(date +%s); mkdir -p "$DIR"
INICIO=$(( ( $(date +%s) / 60 - 60 ) * 60 ))
KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
TAXAS=0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a
CONTRATO=$(docker run --rm --network host -v "$PWD":/w -w /w node:20 sh -c "
until node -e \"fetch('$RPC',{method:'POST',headers:{'content-type':'application/json'},body:'{\\\"jsonrpc\\\":\\\"2.0\\\",\\\"id\\\":1,\\\"method\\\":\\\"eth_chainId\\\"}'}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))\"; do sleep 1; done
node --input-type=module -e \"
import fs from 'node:fs';
import { createPublicClient, createWalletClient, http } from './servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from './servidor/node_modules/viem/_esm/accounts/index.js';
import { foundry } from './servidor/node_modules/viem/_esm/chains/index.js';
const a = privateKeyToAccount('$KEY');
const w = createWalletClient({ chain: foundry, transport: http('$RPC'), account: a });
const l = createPublicClient({ chain: foundry, transport: http('$RPC') });
const art = JSON.parse(fs.readFileSync('contrato/out/Grao.sol/Grao.json', 'utf8'));
const h = await w.deployContract({ abi: art.abi, bytecode: art.bytecode.object, args: [a.address, a.address, '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', ${INICIO}n, 10n] });
console.log((await l.waitForTransactionReceipt({ hash: h })).contractAddress);
\"")
echo "contrato local $CONTRATO"
COMUM="-e BANCO=/w/$DIR/grao.db -e INICIO=$INICIO -e SEGREDO=teste-carteira -e RPC_URL=$RPC -e CHAIN_ID=31337 -e CONTRATO=$CONTRATO -e CHAVE_PUBLICADOR=$KEY -e CONFIRMACOES=2 -e MERCADO=desligado"
docker run --rm --network host -v "$PWD":/w -w /w $COMUM node:20 node testes/carteira-preparar.mjs
subir() {
  docker rm -f grao-teste-cart >/dev/null 2>&1 || true
  docker run -d --name grao-teste-cart --network host -v "$PWD":/w -w /w/servidor $COMUM -e PORTA=$PORTA -e SITE_DIR=/w/site \
    -e CHAVE_TAXAS=$TAXAS -e TAXAS_ENVIOS_CONTA_DIA=3 -e TAXAS_TETO_DIA_BRL=${TETO:-100000} "$@" node:20 node src/index.js >/dev/null
  sleep 3
}
subir
docker logs grao-teste-cart 2>&1 | tail -2
docker run --rm --network host -v "$PWD":/w -w /w -e RPC_URL=$RPC -e CONTRATO=$CONTRATO -e API=http://127.0.0.1:$PORTA node:20 node testes/carteira-api.mjs \
  || { docker logs grao-teste-cart 2>&1 | tail -20; exit 1; }
docker run --rm --network host -v "$PWD":/w -v "${SHOTS:-/tmp}":/s -w /w/testes -e RPC_URL=$RPC -e CONTRATO=$CONTRATO -e API=http://127.0.0.1:$PORTA \
  mcr.microsoft.com/playwright:v1.62.1-jammy node carteira-tela.mjs || { docker logs grao-teste-cart 2>&1 | tail -20; exit 1; }
# teto do dia: com um teto minúsculo, o servidor recusa e não gasta nada
TETO=0.0000001 subir
R=$(curl -s -X POST -H 'content-type: application/json' -d '{"conta":"0xdb2430b4e9ac14be6554d3942822be74811a1af9"}' http://127.0.0.1:$PORTA/api/sacar-sem-taxa)
echo "$R" | grep -q 'acabou' && echo "ok   teto do dia: recusa quando o gasto passaria do teto" || { echo "FALHOU teto: $R"; exit 1; }
# chave de taxas sem ETH: a taxa grátis aparece desligada (o site esconde os botões)
subir -e CHAVE_TAXAS=0x7777777777777777777777777777777777777777777777777777777777777777
curl -s http://127.0.0.1:$PORTA/api/taxas | grep -q '"semSaldo":true' && echo "ok   chave de taxas sem ETH: taxa grátis desligada para o site" || { echo "FALHOU sem saldo"; exit 1; }
# sem a chave de taxas: o site esconde o botão e a API recusa
docker rm -f grao-teste-cart >/dev/null; docker run -d --name grao-teste-cart --network host -v "$PWD":/w -w /w/servidor $COMUM -e PORTA=$PORTA -e SITE_DIR=/w/site node:20 node src/index.js >/dev/null; sleep 3
curl -s http://127.0.0.1:$PORTA/api/taxas | grep -q '"ativo":false' && echo "ok   sem CHAVE_TAXAS a taxa grátis fica desligada" || { echo "FALHOU desligada"; exit 1; }
docker logs grao-teste-cart 2>&1 | grep -i "erro\|error" | head -5 || true
echo "carteira: tudo ok"
