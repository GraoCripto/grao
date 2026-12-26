#!/bin/sh
# Monta o site e troca o conteúdo de /var/www/graocripto (nginx serve direto, sem reiniciar nada).
#   REDE=teste scripts/publicar-site.sh   → com a faixa de "fase de testes"
set -e
cd "$(dirname "$0")/.."
bash scripts/montar-isolado.sh   # sem internet, sem root e sem enxergar as chaves
mkdir -p /var/www/graocripto.novo
cp -a site/. /var/www/graocripto.novo/
rm -rf /var/www/graocripto.antigo
mv /var/www/graocripto /var/www/graocripto.antigo
mv /var/www/graocripto.novo /var/www/graocripto
echo "site publicado em /var/www/graocripto (o anterior ficou em /var/www/graocripto.antigo)"
