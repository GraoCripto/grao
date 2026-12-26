#!/bin/sh
# Texto semanal do tópico (scripts/texto-semanal.mjs), pelo cron. O programa só enxerga o próprio arquivo e
# a pasta onde grava os textos: não vê as chaves nem o servidor/.env.
set -e
cd "$(dirname "$0")/.."
UID_SEMANAL=64013
mkdir -p divulgacao/semanal && chown -R $UID_SEMANAL:$UID_SEMANAL divulgacao/semanal
docker run --rm --network host --user $UID_SEMANAL:$UID_SEMANAL --read-only --cap-drop ALL --security-opt no-new-privileges --memory 200m \
  -e NTFY="${NTFY:-}" -e SAIDA=/saida ${HOJE:+-e HOJE=$HOJE} \
  -v "$PWD/scripts/texto-semanal.mjs":/w/texto-semanal.mjs:ro -v "$PWD/divulgacao/semanal":/saida -w /w node:20 node texto-semanal.mjs
