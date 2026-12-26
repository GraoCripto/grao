// Os dados fixos do Grão na rede Base, escritos aqui dentro de propósito: a conferência (comum/conferir.js)
// parte destes valores e NÃO do que o servidor informa. Assim um servidor adulterado não consegue apontar
// para outro contrato, esconder os primeiros eventos ou mudar as regras. Confira no explorador:
// https://basescan.org/address/0x6c926f07d7f058ba22cc2b2b5ba8632f4b698ade
export const OFICIAL = Object.freeze({
  contrato: '0x6c926f07d7f058ba22cc2b2b5ba8632f4b698ade',
  chainId: 8453,
  inicio: 1796526000,        // `inicio` do contrato (06/12/2026 00:00 de Brasília)
  desdeBloco: 66630876n,     // bloco da Base onde o contrato nasceu
  dificMin: 16,
  quedaDesde: 15810,         // minuto em que começou a queda rápida da dificuldade
  registrosSemDiario: 0,     // todos os registros deste contrato têm diário, desde o nº 1
  desafio: Object.freeze({
    desdeMinuto: 4320,       // daqui em diante o desafio mistura um bloco da Base
    recuoS: 12,
    // resumo do segredo, publicado antes de ele ser usado
    compromissoDoSegredo: '0xe073a8a7ec7188d80f42993cfee33297afff55d66a102cd329fee1608f7f1685',
  }),
});
