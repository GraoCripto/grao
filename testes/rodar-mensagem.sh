#!/bin/sh
# Mensagem no bloco de ponta a ponta numa blockchain local (anvil): contrato, servidor e site novos,
# GRAO e ETH de teste. Nada encosta na rede real nem no banco de produção.
set -e
cd "$(dirname "$0")/.."
RPC=http://127.0.0.1:8548; PORTA=3093
docker rm -f anvil-msg grao-teste-msg ntfy-falso-msg >/dev/null 2>&1 || true
docker run -d --name anvil-msg --network host ghcr.io/foundry-rs/foundry:stable "anvil --port 8548 --block-time 1 --silent" >/dev/null
trap 'docker rm -f anvil-msg grao-teste-msg ntfy-falso-msg >/dev/null 2>&1' EXIT
DIR=testes/dados/mensagem-$(date +%s); mkdir -p "$DIR"
# "celular de mentira": recebe os avisos que iriam para o ntfy e guarda num arquivo
docker run -d --name ntfy-falso-msg --network host -v "$PWD":/w node:20 node -e "
require('http').createServer((q,r)=>{let b='';q.on('data',c=>b+=c);q.on('end',()=>{require('fs').appendFileSync('/w/$DIR/ntfy.jsonl',JSON.stringify({headers:q.headers,corpo:b})+'\\n');r.end('ok')})}).listen(3095,'127.0.0.1')" >/dev/null
INICIO=$(( ( $(date +%s) / 60 - 60 ) * 60 ))
KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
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
docker run -d --name grao-teste-msg --network host -v "$PWD":/w -w /w/servidor \
  -e BANCO=/w/$DIR/grao.db -e INICIO=$INICIO -e SEGREDO=teste-mensagem -e DIFIC_MIN=8 -e PORTA=$PORTA \
  -e RPC_URL=$RPC -e CHAIN_ID=31337 -e CONTRATO=$CONTRATO -e SITE_DIR=/w/site -e MERCADO=desligado \
  -e NTFY=http://127.0.0.1:3095/grao-teste -e SITE_URL=http://127.0.0.1:$PORTA \
  -e POOL_MANAGER=0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc node:20 node src/index.js >/dev/null
sleep 3
docker logs grao-teste-msg 2>&1 | tail -2
SAIDA=$(docker run --rm --network host -v "$PWD":/w -w /w -e RPC_URL=$RPC -e CONTRATO=$CONTRATO -e API=http://127.0.0.1:$PORTA node:20 node testes/mensagem.mjs) || { echo "$SAIDA"; docker logs grao-teste-msg 2>&1 | tail -20; exit 1; }
echo "$SAIDA"
MSG_BLOCO=$(echo "$SAIDA" | sed -n 's/^MSG_BLOCO=//p')
docker run --rm --network host -v "$PWD":/w -v "${SHOTS:-/tmp}":/s -w /w/testes -e RPC_URL=$RPC -e API=http://127.0.0.1:$PORTA -e MSG_BLOCO=$MSG_BLOCO \
  mcr.microsoft.com/playwright:v1.62.1-jammy node mensagem-tela.mjs
# moderador esconde a primeira mensagem: some do site, o resto continua
docker exec grao-teste-msg node -e "const D=require('better-sqlite3');const d=new D('$( echo /w/$DIR/grao.db )');console.log('escondidas:', d.prepare('UPDATE mensagens SET oculta=1 WHERE bloco=?').run($MSG_BLOCO).changes)"
curl -s "http://127.0.0.1:$PORTA/api/bloco/$MSG_BLOCO" | grep -q '"texto":null,"oculta":true' && echo "ok   mensagem escondida pelo moderador some do site" || { echo "FALHOU: esconder"; exit 1; }
docker logs grao-teste-msg 2>&1 | grep -i "mensagem\|erro" | tail -8
# reconferência na partida: uma mensagem válida marcada como recusada (como aconteceu em 07/12 com
# a carteira de conta inteligente) volta a valer no próximo bloco livre; recusa de verdade continua recusada
docker exec grao-teste-msg node -e "const D=require('better-sqlite3');const d=new D('/w/$DIR/grao.db');console.log('simuladas:', d.prepare(\"UPDATE mensagens SET texto=NULL, erro='utf8', bloco=NULL WHERE texto='Segunda mensagem'\").run().changes)"
docker restart grao-teste-msg >/dev/null; sleep 6
docker logs --since 10s grao-teste-msg 2>&1 | grep -i 'recusada antes' && echo "ok   recusada por engano virou mensagem na partida" || { echo "FALHOU: rever recusadas"; exit 1; }
R=$(curl -s "http://127.0.0.1:$PORTA/api/mensagens")
echo "$R" | grep -q '"texto":"Segunda mensagem"' && echo "ok   ela aparece na lista" || { echo "FALHOU: lista"; exit 1; }
echo "$R" | grep -q '"erro":"ref"' && echo "ok   a recusa verdadeira (texto trocado) continua recusada" || { echo "FALHOU: recusa ref sumiu"; exit 1; }
# revisão automática, aviso no celular e botões de moderação
docker run --rm --network host -v "$PWD":/w -w /w -e RPC_URL=$RPC -e CONTRATO=$CONTRATO -e API=http://127.0.0.1:$PORTA -e NTFY_ARQ=/w/$DIR/ntfy.jsonl node:20 node testes/mensagem-moderacao.mjs
# apelido no ranking: servidor e tela
docker run --rm --network host -v "$PWD":/w -w /w -e RPC_URL=$RPC -e CONTRATO=$CONTRATO -e API=http://127.0.0.1:$PORTA -e NTFY_ARQ=/w/$DIR/ntfy.jsonl node:20 node testes/apelido.mjs
docker run --rm --network host -v "$PWD":/w -v "${SHOTS:-/tmp}":/s -w /w/testes -e RPC_URL=$RPC -e API=http://127.0.0.1:$PORTA -e MSG_BLOCO=$MSG_BLOCO \
  mcr.microsoft.com/playwright:v1.62.1-jammy node apelido-tela.mjs
# livro: regras, API (saldos conferidos com a rede) e tela
docker run --rm -v "$PWD":/w -w /w node:20 node testes/livro-unidade.mjs | tail -1
docker run --rm --network host -v "$PWD":/w -w /w -e RPC_URL=$RPC -e CONTRATO=$CONTRATO -e API=http://127.0.0.1:$PORTA node:20 node testes/livro.mjs
docker run --rm --network host -v "$PWD":/w -v "${SHOTS:-/tmp}":/s -w /w/testes -e API=http://127.0.0.1:$PORTA \
  mcr.microsoft.com/playwright:v1.62.1-jammy node livro-tela.mjs
