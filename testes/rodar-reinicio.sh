#!/bin/sh
# Roda testes/reinicio.mjs com banco novo (não usa rede nem anvil).
set -e
cd "$(dirname "$0")/.."
DIR=testes/dados/reinicio; mkdir -p "$DIR"
docker run --rm --network none -v "$PWD":/w -w /w -e BANCO=/w/$DIR/grao.db -e PORTA=3074 node:20 node testes/reinicio.mjs
