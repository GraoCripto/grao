// Regras do livro (comum/livro.js): como os Transfer de uma transação viram linhas. Sem blockchain.
import assert from 'node:assert/strict';
import { linhasDaTransacao, ZERO } from '../comum/livro.js';

const C = '0x' + 'c0'.repeat(20); // contrato (caixa dos mineradores)
const P = '0x' + 'aa'.repeat(20); // pool
const R = '0x' + '77'.repeat(20); // roteador da Uniswap (intermediário)
const A = '0x' + '0a'.repeat(20);
const B = '0x' + '0b'.repeat(20);
const opc = { contrato: C, pool: P };
let ok = 0;
const caso = (nome, real, esperado) => { assert.deepEqual(real, esperado, nome); console.log('ok  ', nome); ok++; };
const sem = (ls) => ls.map(({ eth, ...x }) => x);

caso('saque criado na hora', sem(linhasDaTransacao([{ de: ZERO, para: A, valor: 100n }], { ...opc, temSaque: true })),
  [{ tipo: 'saque', de: C, para: A, valor: 100n }]);
caso('saque em duas partes (caixa + criado) vira uma linha só', sem(linhasDaTransacao([{ de: C, para: A, valor: 30n }, { de: ZERO, para: A, valor: 70n }], { ...opc, temSaque: true })),
  [{ tipo: 'saque', de: C, para: A, valor: 100n }]);
caso('criado sem evento de saque não é chamado de saque', linhasDaTransacao([{ de: ZERO, para: A, valor: 5n }], opc)[0].tipo, 'transferencia');
caso('mensagem: queima 100%', sem(linhasDaTransacao([{ de: A, para: ZERO, valor: 10000n }], opc)),
  [{ tipo: 'queima', de: A, para: ZERO, valor: 10000n }]);
caso('pagamento dividido: queima, mineradores e recebedor', sem(linhasDaTransacao([
  { de: A, para: ZERO, valor: 10n }, { de: A, para: C, valor: 20n }, { de: A, para: B, valor: 70n }], opc)),
  [{ tipo: 'queima', de: A, para: ZERO, valor: 10n }, { tipo: 'mineradores', de: A, para: C, valor: 20n }, { tipo: 'transferencia', de: A, para: B, valor: 70n }]);
caso('transferência simples', sem(linhasDaTransacao([{ de: A, para: B, valor: 5n }], opc)),
  [{ tipo: 'transferencia', de: A, para: B, valor: 5n }]);
caso('compra pelo roteador: o roteador some, fica pool → comprador', sem(linhasDaTransacao([{ de: P, para: R, valor: 500n }, { de: R, para: A, valor: 500n }], { ...opc, eventosPool: { troca: true, trocas: [], liquidez: false } })),
  [{ tipo: 'compra', de: P, para: A, valor: 500n }]);
caso('venda pelo roteador', sem(linhasDaTransacao([{ de: A, para: R, valor: 800n }, { de: R, para: P, valor: 800n }], { ...opc, eventosPool: { troca: true, trocas: [], liquidez: false } })),
  [{ tipo: 'venda', de: A, para: P, valor: 800n }]);
caso('compra: ETH pago vem da troca quando o lado GRAO bate',
  linhasDaTransacao([{ de: P, para: A, valor: 500n }], { ...opc, eventosPool: { troca: true, trocas: [{ amount0: -7n, amount1: 500n }], liquidez: false } })[0].eth, 7n);
caso('compra: ETH fica vazio quando o GRAO não bate (troca de outra pool)',
  linhasDaTransacao([{ de: P, para: A, valor: 500n }], { ...opc, eventosPool: { troca: true, trocas: [{ amount0: -7n, amount1: 499n }], liquidez: false } })[0].eth, null);
caso('pôr liquidez na pool', linhasDaTransacao([{ de: A, para: P, valor: 9n }], { ...opc, eventosPool: { troca: false, trocas: [], liquidez: true } })[0].tipo, 'liquidez-entrou');
caso('tirar liquidez da pool', linhasDaTransacao([{ de: P, para: A, valor: 9n }], { ...opc, eventosPool: { troca: false, trocas: [], liquidez: true } })[0].tipo, 'liquidez-saiu');
caso('sem evento da pool (só Transfer), entrada na pool conta como venda', linhasDaTransacao([{ de: A, para: P, valor: 9n }], opc)[0].tipo, 'venda');
caso('ida e volta na mesma transação não aparece', linhasDaTransacao([{ de: A, para: B, valor: 5n }, { de: B, para: A, valor: 5n }], opc), []);
caso('comprar e já mandar para outra carteira: compra para quem ficou com o GRAO', sem(linhasDaTransacao([{ de: P, para: A, valor: 50n }, { de: A, para: B, valor: 50n }], { ...opc, eventosPool: { troca: true, trocas: [], liquidez: false } })),
  [{ tipo: 'compra', de: P, para: B, valor: 50n }]);
console.log(`\n${ok} casos do livro (regras) passaram`);
