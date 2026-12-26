#!/bin/bash
# Monta o site numa caixa fechada: sem internet, sem root e enxergando SÓ os arquivos que viram página.
# As chaves (chaves/), o servidor/.env e o banco não entram: mesmo que uma biblioteca da montagem fosse
# adulterada, ela não teria o que ler nem para onde mandar. O resultado sai numa pasta nova, é conferido e
# só então vai para site/ e minerador/dist/.
#   REDE=teste, AVISO="texto" e SERVIDOR_PADRAO: ver scripts/montar.mjs
set -euo pipefail
cd "$(dirname "$0")/.."
UID_MONTAR=64012
SAI=$(mktemp -d "${TMPDIR:-/tmp}/grao-montar-XXXXXX")
trap 'rm -rf "$SAI"' EXIT
mkdir "$SAI/site" "$SAI/minerador"
chown $UID_MONTAR:$UID_MONTAR "$SAI/site" "$SAI/minerador"; chmod 711 "$SAI"
docker run --rm --network none --user $UID_MONTAR:$UID_MONTAR --read-only --tmpfs /tmp:size=64m --memory 700m \
  --cap-drop ALL --security-opt no-new-privileges --pids-limit 100 \
  -e HOME=/tmp -e REDE="${REDE:-}" -e AVISO="${AVISO:-}" -e SERVIDOR_PADRAO="${SERVIDOR_PADRAO:-https://graocripto.com.br}" \
  -e SAIDA_SITE=/saida/site -e SAIDA_MINERADOR=/saida/minerador \
  -v "$PWD/package.json":/w/package.json:ro \
  -v "$PWD/node_modules":/w/node_modules:ro \
  -v "$PWD/comum":/w/comum:ro \
  -v "$PWD/site-src":/w/site-src:ro \
  -v "$PWD/scripts/montar.mjs":/w/scripts/montar.mjs:ro \
  -v "$PWD/scripts/conferir.mjs":/w/scripts/conferir.mjs:ro \
  -v "$PWD/minerador/minerar.mjs":/w/minerador/minerar.mjs:ro \
  -v "$PWD/divulgacao/basescan":/w/divulgacao/basescan:ro \
  -v "$SAI/site":/saida/site -v "$SAI/minerador":/saida/minerador \
  -w /w node:20 node scripts/montar.mjs
# só arquivos comuns (nada de atalhos que levem a outra pasta) e as páginas principais no lugar
[ -z "$(find "$SAI" ! -type f ! -type d)" ] || { echo "a montagem criou algo que não é arquivo comum: nada foi publicado" >&2; exit 1; }
for f in site/index.html site/en/index.html site/minerar.html site/carteira.html site/conferir.html site/saque-emergencia.html \
  site/grao.css site/js/base.js site/js/trabalhador.js site/js/coordenador.js site/download/graominer.zip site/download/grao-conferir.mjs minerador/graominer.cjs; do
  [ -s "$SAI/$f" ] || { echo "faltou $f na montagem: nada foi publicado" >&2; exit 1; }
done
chown -R root:root "$SAI/site" "$SAI/minerador"
find "$SAI/site" "$SAI/minerador" -type d -exec chmod 755 {} + -o -type f -exec chmod 644 {} +
chmod 755 "$SAI/minerador/minerar.sh"
mkdir -p site minerador/dist
cp -a "$SAI/site/." site/
cp -a "$SAI/minerador/." minerador/dist/
