#!/bin/sh
# Telas da Fazenda e da Cápsula com pagamento numa blockchain local (anvil). Nada real é tocado.
# O site precisa estar montado (scripts/montar.mjs). SHOTS=pasta guarda as imagens.
set -e
cd "$(dirname "$0")/.."
RPC=http://127.0.0.1:8549; PORTA=3098; DIR=testes/dados/fazenda-tela-$(date +%s); mkdir -p "$DIR"
trap 'docker rm -f anvil-faz grao-teste-faz-tela >/dev/null 2>&1' EXIT
docker run -d --name anvil-faz --network host ghcr.io/foundry-rs/foundry:stable "anvil --port 8549 --block-time 1 --base-fee 1000000 --silent" >/dev/null
INICIO=$(( ( $(date +%s) / 60 - 3000 ) * 60 ))
KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
sleep 1
CONTRATO=$(docker run --rm --network host -v "$PWD":/w -w /w node:20 node --input-type=module -e "
import fs from 'node:fs';
import { createPublicClient, createWalletClient, http } from './servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from './servidor/node_modules/viem/_esm/accounts/index.js';
import { foundry } from './servidor/node_modules/viem/_esm/chains/index.js';
const a = privateKeyToAccount('$KEY'), t = { chain: foundry, transport: http('$RPC') }, l = createPublicClient(t);
for (let i = 0; i < 20; i++) { try { await l.getChainId(); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
const art = JSON.parse(fs.readFileSync('contrato/out/Grao.sol/Grao.json', 'utf8'));
const h = await createWalletClient({ ...t, account: a }).deployContract({ abi: art.abi, bytecode: art.bytecode.object, args: [a.address, a.address, '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', ${INICIO}n, 10n] });
console.log((await l.waitForTransactionReceipt({ hash: h })).contractAddress);")
COMUM="-e BANCO=/w/$DIR/grao.db -e INICIO=$INICIO -e SEGREDO=teste-fazenda -e MERCADO=desligado -e HORA_TESTE_ARQ=/w/$DIR/hora -e RPC_URL=$RPC -e CHAIN_ID=31337 -e CONTRATO=$CONTRATO"
docker run --rm --network host -v "$PWD":/w -w /w $COMUM node:20 node testes/fazenda-preparar.mjs
docker run -d --name grao-teste-faz-tela --network host --memory 250m -v "$PWD":/w -w /w/servidor $COMUM -e PORTA=$PORTA -e SITE_DIR=/w/site -e LIMITE_POR_MINUTO=100000 \
  -e CHAVE_TAXAS=0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e -e TAXAS_TETO_DIA_BRL=100000 -e TAXAS_IP_DIA=1000 -e TAXAS_QUEIMAS_CONTA_DIA=4 -e TAXAS_QUEIMA_MAX_ETH=0.001 -e POOL_MANAGER=0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc -e FAZENDA=ligada -e CAPSULA=ligada node:20 node src/index.js >/dev/null
for i in 1 2 3 4 5 6 7 8 9 10; do curl -sf -o /dev/null http://127.0.0.1:$PORTA/api/fazenda && break; sleep 1; done
# pagamento sem MetaMask, pela API: roda junto com as telas
(docker run --rm --network host -v "$PWD":/w -w /w $COMUM -e API=http://127.0.0.1:$PORTA node:20 node testes/queima-gratis-api.mjs > "$DIR/queima.log" 2>&1; echo "saida $?" >> "$DIR/queima.log") &
docker run --rm --network host --memory 900m -v "$PWD":/w -v "${SHOTS:-/tmp}":/s -w /w/testes $COMUM -e API=http://127.0.0.1:$PORTA mcr.microsoft.com/playwright:v1.62.1-jammy node fazenda-tela.mjs \
  || { docker logs grao-teste-faz-tela 2>&1 | tail -20; exit 1; }
wait; cat "$DIR/queima.log"; grep -q '^saida 0' "$DIR/queima.log"
docker logs grao-teste-faz-tela 2>&1 | grep -iE "erro|error" | head -5 || true
