#!/bin/sh
# Roda testes/muitas-contas.mjs num anvil local, com contrato e banco novos e a memória do servidor real.
# N = número de contas (padrão 50000). PORTA_ANVIL e PORTA mudam as portas.
set -e
cd "$(dirname "$0")/.."
PORTA_ANVIL=${PORTA_ANVIL:-8561}; PORTA=${PORTA:-3061}; NOME=anvil-muitas-$PORTA_ANVIL
docker run -d --rm --name $NOME --network host ghcr.io/foundry-rs/foundry:stable "anvil --port $PORTA_ANVIL --block-time 1 --silent" >/dev/null
trap 'docker rm -f $NOME >/dev/null 2>&1' EXIT
DIR=testes/dados/muitas-$PORTA; rm -rf "$DIR"; mkdir -p "$DIR"
INICIO=$(( ( $(date +%s) / 60 - 60 ) * 60 ))
KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
sleep 2
CONTRATO=$(docker run --rm --network host -v "$PWD":/w -w /w node:20 node --input-type=module -e "
import fs from 'node:fs';
import { createPublicClient, createWalletClient, http } from './servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from './servidor/node_modules/viem/_esm/accounts/index.js';
import { foundry } from './servidor/node_modules/viem/_esm/chains/index.js';
const a = privateKeyToAccount('$KEY'), t = http('http://127.0.0.1:$PORTA_ANVIL');
const w = createWalletClient({ chain: foundry, transport: t, account: a }), l = createPublicClient({ chain: foundry, transport: t });
const art = JSON.parse(fs.readFileSync('contrato/out/Grao.sol/Grao.json', 'utf8'));
const h = await w.deployContract({ abi: art.abi, bytecode: art.bytecode.object, args: [a.address, a.address, '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', ${INICIO}n, 10n] });
console.log((await l.waitForTransactionReceipt({ hash: h })).contractAddress);")
docker run --rm --network host --memory 250m --cpus 1 -v "$PWD":/w -w /w -e N=${N:-50000} -e BANCO=/w/$DIR/grao.db -e INICIO=$INICIO -e SEGREDO=teste \
  -e RPC_URL=http://127.0.0.1:$PORTA_ANVIL -e CHAIN_ID=31337 -e CHAVE_PUBLICADOR=$KEY -e CONTRATO=$CONTRATO -e CONFIRMACOES=1 -e PORTA=$PORTA \
  -e DESDE_BLOCO=0 -e PUBLICAR_A_CADA_MIN=99999999 -e MERCADO=desligado node:20 node testes/muitas-contas.mjs
