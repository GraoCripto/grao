// Os arquivos de /js/ ficam guardados por um ano no navegador. Com a versão no endereço, cada publicação do
// site baixa os trabalhadores novos: senão um navegador poderia minerar com uma versão velha deles.
/* global VERSAO_DO_SITE */
export const comVersao = (arquivo) => `${arquivo}?v=${VERSAO_DO_SITE}`;
