#!/bin/sh
# Monta o site e troca o conteúdo de /var/www/graocripto (nginx serve direto, sem reiniciar nada).
#   REDE=teste scripts/publicar-site.sh   → com a faixa de "fase de testes"
set -e
cd "$(dirname "$0")/.."
docker run --rm --memory 700m -e REDE="${REDE:-}" -e AVISO="${AVISO:-}" -e SERVIDOR_PADRAO="${SERVIDOR_PADRAO:-https://graocripto.com.br}" -v "$PWD":/w -w /w node:20 node scripts/montar.mjs
mkdir -p /var/www/graocripto.novo
cp -a site/. /var/www/graocripto.novo/
rm -rf /var/www/graocripto.antigo
mv /var/www/graocripto /var/www/graocripto.antigo
mv /var/www/graocripto.novo /var/www/graocripto
echo "site publicado em /var/www/graocripto (o anterior ficou em /var/www/graocripto.antigo)"
