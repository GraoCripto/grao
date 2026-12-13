#!/bin/sh
# Um ladrão tenta ficar com o GRAO de outra pessoa (testes/roubo.mjs), num anvil local:
# contrato, banco e servidor novos, chaves de teste. Nada encosta na rede real nem no banco de produção.
set -e
cd "$(dirname "$0")/.."
RPC=http://127.0.0.1:8554; PORTA=3097
docker rm -f anvil-roubo grao-teste-roubo >/dev/null 2>&1 || true
docker run -d --name anvil-roubo --network host ghcr.io/foundry-rs/foundry:stable "anvil --port 8554 --block-time 1 --silent" >/dev/null
trap 'docker rm -f anvil-roubo grao-teste-roubo >/dev/null 2>&1' EXIT
DIR=testes/dados/roubo-$(date +%s); mkdir -p "$DIR"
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
  docker rm -f grao-teste-roubo >/dev/null 2>&1 || true
  docker run -d --name grao-teste-roubo --network host -v "$PWD":/w -w /w/servidor $COMUM -e PORTA=$PORTA -e SITE_DIR=/w/site \
    -e CHAVE_TAXAS=$TAXAS -e TAXAS_ENVIOS_CONTA_DIA=3 -e TAXAS_TETO_DIA_BRL=${TETO:-100000} "$@" node:20 node src/index.js >/dev/null
  sleep 3
}
subir
docker logs grao-teste-roubo 2>&1 | tail -2
docker run --rm --network host -v "$PWD":/w -w /w -e RPC_URL=$RPC -e CONTRATO=$CONTRATO -e API=http://127.0.0.1:$PORTA node:20 node testes/roubo.mjs \
  || { docker logs grao-teste-roubo 2>&1 | tail -20; exit 1; }
