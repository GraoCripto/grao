#!/bin/sh
# Roda testes/publicacao-segura.mjs num anvil local (blocos a cada 1 s), com contrato e banco novos.
set -e
cd "$(dirname "$0")/.."
docker rm -f anvil-teste >/dev/null 2>&1 || true
docker run -d --name anvil-teste --network host ghcr.io/foundry-rs/foundry:stable "anvil --port 8547 --block-time 1 --silent" >/dev/null
trap 'docker rm -f anvil-teste >/dev/null 2>&1' EXIT
DIR=testes/dados/diario-$(date +%s); mkdir -p "$DIR"
INICIO=$(( ( $(date +%s) / 60 - 60 ) * 60 ))
KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
docker run --rm --network host -v "$PWD":/w -w /w node:20 sh -c "
until node -e \"fetch('http://127.0.0.1:8547',{method:'POST',headers:{'content-type':'application/json'},body:'{\\\"jsonrpc\\\":\\\"2.0\\\",\\\"id\\\":1,\\\"method\\\":\\\"eth_chainId\\\"}'}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))\"; do sleep 1; done
CONTRATO=\$(node --input-type=module -e \"
import fs from 'node:fs';
import { createPublicClient, createWalletClient, http } from './servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from './servidor/node_modules/viem/_esm/accounts/index.js';
import { foundry } from './servidor/node_modules/viem/_esm/chains/index.js';
const a = privateKeyToAccount('$KEY');
const w = createWalletClient({ chain: foundry, transport: http('http://127.0.0.1:8547'), account: a });
const l = createPublicClient({ chain: foundry, transport: http('http://127.0.0.1:8547') });
const art = JSON.parse(fs.readFileSync('contrato/out/Grao.sol/Grao.json', 'utf8'));
const h = await w.deployContract({ abi: art.abi, bytecode: art.bytecode.object, args: [a.address, a.address, '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', ${INICIO}n, 10n] });
console.log((await l.waitForTransactionReceipt({ hash: h })).contractAddress);
\")
echo contrato local \$CONTRATO
export BANCO=/w/$DIR/grao.db INICIO=$INICIO SEGREDO=teste-diario RPC_URL=http://127.0.0.1:8547 CHAIN_ID=31337 \
  CHAVE_PUBLICADOR=$KEY CONTRATO=\$CONTRATO CONFIRMACOES=1 PORTA=3051 DESDE_BLOCO=0 PUBLICAR_A_CADA_MIN=99999999
node testes/diario-conferir.mjs
"
