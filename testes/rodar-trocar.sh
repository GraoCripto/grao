#!/bin/sh
# Roda troca-fork.mjs e trocar-tela.mjs contra uma cópia da Base (anvil --fork-url). A cópia é de um bloco
# antes da venda de 19/12/2026, quando a pool tinha ETH dos dois lados. FORK_RPC precisa ter histórico.
set -e
cd "$(dirname "$0")/.."
RPC=${FORK_RPC:-https://mainnet.base.org}; P=8571
trap 'docker rm -f anvil-fork >/dev/null 2>&1' EXIT
docker run -d --name anvil-fork --network host ghcr.io/foundry-rs/foundry:stable "anvil --fork-url $RPC --fork-block-number ${FORK_BLOCO:-72499600} --port $P --silent" >/dev/null
sleep 8
docker run --rm --network host -v "$PWD":/w -w /w -e RPC_URL=http://127.0.0.1:$P node:20 node testes/troca-fork.mjs
docker run --rm --network host --shm-size=512m -v "$PWD":/w -v "${SHOTS:-/tmp}":/s -w /w/testes -e RPC_URL=http://127.0.0.1:$P mcr.microsoft.com/playwright:v1.62.1-jammy node trocar-tela.mjs
