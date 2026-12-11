#!/bin/sh
# Saque automático de ponta a ponta num anvil local: contrato, banco e servidor novos, chaves de teste.
# Registro 1 (abaixo do mínimo para todos) → liga pela API e pela tela → o servidor propõe o registro 2
# → quando vale, confere quem recebeu sozinho. Nada encosta na rede real nem no banco de produção.
set -e
cd "$(dirname "$0")/.."
RPC=http://127.0.0.1:8552; PORTA=3093
docker rm -f anvil-auto grao-teste-auto >/dev/null 2>&1 || true
docker run -d --name anvil-auto --network host ghcr.io/foundry-rs/foundry:stable "anvil --port 8552 --block-time 1 --silent" >/dev/null
trap 'docker rm -f anvil-auto grao-teste-auto >/dev/null 2>&1' EXIT
DIR=testes/dados/saque-auto-$(date +%s); mkdir -p "$DIR"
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
COMUM="-e BANCO=/w/$DIR/grao.db -e INICIO=$INICIO -e SEGREDO=teste-auto -e RPC_URL=$RPC -e CHAIN_ID=31337 -e CONTRATO=$CONTRATO -e CHAVE_PUBLICADOR=$KEY -e CONFIRMACOES=2 -e MERCADO=desligado"
docker run --rm --network host -v "$PWD":/w -w /w node:20 node scripts/montar.mjs >/dev/null
docker run --rm --network host -v "$PWD":/w -w /w $COMUM node:20 node testes/saque-auto-preparar.mjs
subir() {
  docker rm -f grao-teste-auto >/dev/null 2>&1 || true
  docker run -d --name grao-teste-auto --network host -v "$PWD":/w -w /w/servidor $COMUM -e PORTA=$PORTA -e SITE_DIR=/w/site \
    -e CHAVE_TAXAS=$TAXAS -e TAXAS_SAQUE_AUTO_MIN=5000 -e PUBLICAR_A_CADA_MIN=2 -e TAXAS_TETO_DIA_BRL=100000 "$@" node:20 node src/index.js >/dev/null
  sleep 3
}
subir
docker logs grao-teste-auto 2>&1 | tail -2
T="-e RPC_URL=$RPC -e CONTRATO=$CONTRATO -e API=http://127.0.0.1:$PORTA"
docker run --rm --network host -v "$PWD":/w -w /w $T -e FASE=1 node:20 node testes/saque-auto-api.mjs || { docker logs grao-teste-auto 2>&1 | tail -20; exit 1; }
docker run --rm --network host -v "$PWD":/w -v "${SHOTS:-/tmp}":/s -w /w/testes $T mcr.microsoft.com/playwright:v1.62.1-jammy node saque-auto-tela.mjs || { docker logs grao-teste-auto 2>&1 | tail -20; exit 1; }
docker run --rm --network host -v "$PWD":/w -w /w $T -e FASE=2 node:20 node testes/saque-auto-api.mjs || { docker logs grao-teste-auto 2>&1 | tail -30; exit 1; }
echo "--- servidor:"; docker logs grao-teste-auto 2>&1 | grep -E "autom|registro|erro|error" | head -20
echo "saque automático: tudo ok"
