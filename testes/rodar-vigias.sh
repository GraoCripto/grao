#!/bin/sh
# Roda testes/vigias.mjs num anvil local. Nada sai da máquina.
set -e
cd "$(dirname "$0")/.."
docker rm -f anvil-vigias >/dev/null 2>&1 || true
docker run -d --name anvil-vigias --network host ghcr.io/foundry-rs/foundry:stable "anvil --port 8581 --silent" >/dev/null
trap 'docker rm -f anvil-vigias >/dev/null 2>&1' EXIT
docker run --rm --network host -v "$PWD":/w:ro -w /w -e RPC_URL=http://127.0.0.1:8581 node:20 node testes/vigias.mjs
