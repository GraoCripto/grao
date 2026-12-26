#!/bin/sh
# Monta vigia-fora/pronto/ (os arquivos que vão para o repositório GraoCripto/vigia), sem internet e sem chaves.
set -e
cd "$(dirname "$0")/.."
mkdir -p vigia-fora/pronto
docker run --rm --network none --cap-drop ALL --user "$(id -u):$(id -g)" -v "$PWD/node_modules":/w/node_modules:ro -v "$PWD/comum":/w/comum:ro -v "$PWD/vigia-fora/vigia-fora.mjs":/w/vigia-fora/vigia-fora.mjs:ro \
  -v "$PWD/package.json":/w/package.json:ro -v "$PWD/vigia-fora/pronto":/s -w /w node:20 node -e "
require('esbuild').buildSync({entryPoints:['vigia-fora/vigia-fora.mjs'],bundle:true,platform:'node',format:'esm',target:'node20',outfile:'/s/vigia-fora.mjs',legalComments:'none',logLevel:'warning',
 banner:{js:\"import { createRequire as __criarRequire } from 'node:module'; const require = __criarRequire(import.meta.url);\"}})"
cp vigia-fora/vigia.yml vigia-fora/pronto/vigia.yml; cp vigia-fora/LEIA-ME.md vigia-fora/pronto/README.md
ls -la vigia-fora/pronto
