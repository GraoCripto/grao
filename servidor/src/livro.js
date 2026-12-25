// Livro: todas as movimentações de GRAO (evento Transfer do token), guardadas no banco para a
// página Livro. Mesmo jeito dos saques (ver saques.js): anda pela blockchain em pedaços de 200 blocos.
//
// Cada transação vira uma ou mais linhas, já com o tipo:
//   saque          o contrato pagou um minerador (criado na hora ou saído do caixa)
//   queima         GRAO destruído (mensagem no bloco, apelido, ou queima direta)
//   mineradores    GRAO pago para o caixa dos mineradores (parte de um pagamento)
//   compra/venda   troca na pool da Uniswap (sai da pool = compra; entra na pool = venda)
//   liquidez-entrou / liquidez-saiu   alguém pôs ou tirou GRAO da pool
//   transferencia  de uma carteira para outra
//
// Intermediários (roteadores da Uniswap, contas que recebem e repassam na mesma transação) somem:
// o livro olha quanto o saldo de cada endereço mudou na transação, não cada repasse.
import { parseAbiItem, createPublicClient, http, toEventSelector, decodeEventLog } from 'viem';
import { config } from './config.js';
import { lerEventos } from './eventos.js';
import { db, lerEstado, gravarEstado } from './db.js';
import { leitor as leitorPadrao } from './publicacao.js';
import { linhasDaTransacao, ZERO } from '../../comum/livro.js';
// tabelas que o livro consulta (saques, mensagens, apelidos)
import './saques.js';
import './mensagens.js';
import './apelidos.js';

const leitor = config.rpcEventos && config.rpcEventos !== config.rpc
  ? createPublicClient({ transport: http(config.rpcEventos) })
  : leitorPadrao;
export { leitor as leitorEventos };

const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const SWAP = parseAbiItem('event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)');
const MODIFY = parseAbiItem('event ModifyLiquidity(bytes32 indexed id, address indexed sender, int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt)');
const T_SWAP = toEventSelector(SWAP);
const T_MODIFY = toEventSelector(MODIFY);

// PoolManager da Uniswap v4 na Base (onde fica o GRAO da pool)
export const POOL = (process.env.POOL_MANAGER || '0x498581ff718922c3f8e6a244956af099b2652b2b').toLowerCase();

const PEDACO = 200n;
const PEDACOS_POR_VEZ = 30;
const CHAVE = 'livro_lido_ate';

db.exec(`
CREATE TABLE IF NOT EXISTS livro (
  ordem INTEGER NOT NULL,  -- bloco * 100000 + índice do primeiro log da transação: ordena e pagina
  n INTEGER NOT NULL,      -- linha dentro da transação
  tx TEXT NOT NULL,
  bloco INTEGER NOT NULL,
  quando INTEGER,
  tipo TEXT NOT NULL,
  de TEXT NOT NULL,
  para TEXT NOT NULL,
  valor TEXT NOT NULL,
  eth TEXT,                -- compra/venda: quanto ETH foi na troca (quando dá para saber)
  PRIMARY KEY (ordem, n)
);
CREATE INDEX IF NOT EXISTS livro_de ON livro (de);
CREATE INDEX IF NOT EXISTS livro_para ON livro (para);
CREATE INDEX IF NOT EXISTS livro_tipo ON livro (tipo, ordem);
`);

const inserir = db.prepare('INSERT OR IGNORE INTO livro (ordem, n, tx, bloco, quando, tipo, de, para, valor, eth) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
const gravarPedaco = db.transaction((linhas, ate) => {
  for (const l of linhas) inserir.run(...l);
  gravarEstado(CHAVE, ate.toString());
});
const qTemSaque = db.prepare('SELECT 1 FROM saques WHERE tx = ? LIMIT 1');
const qPrimeiroSaque = db.prepare('SELECT MIN(bloco) AS b FROM saques');

const ativo = Boolean(config.contrato && config.rpc);
let lendo = false;

/** Lê os próximos pedaços. Só vai até onde os saques já foram lidos (para saber quais são saques). */
export async function acompanharLivro() {
  if (!ativo || lendo) return 0;
  lendo = true;
  let novos = 0;
  try {
    const topo = BigInt(lerEstado('saques_lidos_ate', '-1'));
    let de = BigInt(lerEstado(CHAVE, String(BigInt(config.desdeBloco || 0) - 1n))) + 1n;
    // antes do primeiro saque não existe GRAO nenhum: pula direto para lá
    const primeiro = qPrimeiroSaque.get().b;
    if (primeiro == null) { if (topo >= de) gravarEstado(CHAVE, topo.toString()); return 0; }
    if (de < BigInt(primeiro)) de = BigInt(primeiro);
    for (let k = 0; k < PEDACOS_POR_VEZ && de <= topo; k++) {
      const ate = de + PEDACO - 1n < topo ? de + PEDACO - 1n : topo;
      const logs = await lerEventos(leitor, { address: config.contrato, event: TRANSFER, fromBlock: de, toBlock: ate });
      const porTx = new Map();
      for (const l of logs) {
        const tx = l.transactionHash.toLowerCase();
        if (!porTx.has(tx)) porTx.set(tx, []);
        porTx.get(tx).push(l);
      }
      const linhas = [];
      const horas = new Map();
      for (const [tx, ls] of porTx) {
        const bloco = ls[0].blockNumber;
        if (!horas.has(bloco)) horas.set(bloco, Number((await leitor.getBlock({ blockNumber: bloco })).timestamp));
        const transfers = ls.map((l) => ({ de: l.args.from.toLowerCase(), para: l.args.to.toLowerCase(), valor: l.args.value }));
        let eventosPool = null;
        if (transfers.some((t) => t.de === POOL || t.para === POOL)) {
          const rec = await leitor.getTransactionReceipt({ hash: tx });
          const daPool = rec.logs.filter((l) => l.address.toLowerCase() === POOL);
          const trocas = daPool.filter((l) => l.topics[0] === T_SWAP).map((l) => decodeEventLog({ abi: [SWAP], data: l.data, topics: l.topics }).args);
          eventosPool = { troca: trocas.length > 0, trocas, liquidez: daPool.some((l) => l.topics[0] === T_MODIFY) };
        }
        const ordem = Number(bloco) * 100000 + Math.min(...ls.map((l) => l.logIndex));
        linhasDaTransacao(transfers, { contrato: config.contrato, pool: POOL, temSaque: Boolean(qTemSaque.get(tx)), eventosPool }).forEach((l, n) => {
          linhas.push([ordem, n, tx, Number(bloco), horas.get(bloco), l.tipo, l.de, l.para, l.valor.toString(), l.eth == null ? null : l.eth.toString()]);
        });
      }
      gravarPedaco(linhas, ate);
      novos += linhas.length;
      de = ate + 1n;
    }
  } finally {
    lendo = false;
  }
  return novos;
}

const TIPOS = ['saque', 'queima', 'mineradores', 'compra', 'venda', 'liquidez-entrou', 'liquidez-saiu', 'transferencia'];
const qTudo = db.prepare('SELECT tipo, de, para, valor FROM livro');
const qMensagem = db.prepare('SELECT bloco, oculta FROM mensagens WHERE tx = ? AND texto IS NOT NULL LIMIT 1');
const qApelido = db.prepare('SELECT nome, oculto FROM apelidos WHERE tx = ? AND nome IS NOT NULL LIMIT 1');

const qVersao = db.prepare('SELECT COUNT(*) AS n, MAX(ordem) AS o FROM livro');
let cache = { chave: null };
/** Totais e saldos de todo o livro; refeito só quando entra movimentação nova. */
export function totaisDoLivro() {
  const v = qVersao.get();
  const chave = `${v.n}:${v.o}`;
  if (cache.chave === chave) return cache;
  const soma = Object.fromEntries(TIPOS.map((x) => [x, 0n]));
  const qtd = Object.fromEntries(TIPOS.map((x) => [x, 0]));
  const saldo = new Map();
  for (const l of qTudo.all()) {
    const v = BigInt(l.valor);
    soma[l.tipo] = (soma[l.tipo] || 0n) + v;
    qtd[l.tipo] = (qtd[l.tipo] || 0) + 1;
    if (l.de !== ZERO && l.de !== config.contrato) saldo.set(l.de, (saldo.get(l.de) || 0n) - v);
    if (l.para !== ZERO && l.para !== config.contrato) saldo.set(l.para, (saldo.get(l.para) || 0n) + v);
  }
  const detentores = [...saldo].filter(([, v]) => v > 0n).sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0));
  const existe = detentores.reduce((s, [, v]) => s + v, 0n);

  cache = {
    chave,
    totais: {
      existe: existe.toString(),
      criado: soma.saque.toString(),
      queimado: soma.queima.toString(),
      comprado: soma.compra.toString(),
      vendido: soma.venda.toString(),
      paraMineradores: soma.mineradores.toString(),
      transferido: soma.transferencia.toString(),
      quantidade: qtd,
      carteiras: detentores.filter(([a]) => a !== POOL).length,
    },
    detentores: detentores.slice(0, 50).map(([conta, v]) => ({ conta, saldo: v.toString(), pool: conta === POOL })),
  };
  return cache;
}

/** Resposta de /api/livro: totais, quem tem GRAO e a lista (mais nova primeiro, paginada por `antes`). */
export function resumoLivro({ limite = 100, antes = null, tipo = null, conta = null } = {}) {
  const lim = Math.min(500, Math.max(1, limite));
  const { totais, detentores } = totaisDoLivro();
  const onde = [];
  const args = [];
  if (antes != null) { onde.push('ordem < ?'); args.push(antes); }
  if (tipo && TIPOS.includes(tipo)) { onde.push('tipo = ?'); args.push(tipo); }
  if (conta) { onde.push('(de = ? OR para = ?)'); args.push(conta, conta); }
  const sql = `SELECT * FROM livro ${onde.length ? 'WHERE ' + onde.join(' AND ') : ''} ORDER BY ordem DESC, n ASC LIMIT ?`;
  const lista = db.prepare(sql).all(...args, lim + 1);
  const temMais = lista.length > lim;
  // não corta uma transação no meio da página
  let corte = lista.slice(0, lim);
  if (temMais && corte.length && lista[lim].ordem === corte[corte.length - 1].ordem) {
    const o = corte[corte.length - 1].ordem;
    const resto = db.prepare(`SELECT * FROM livro WHERE ordem = ? ${tipo && TIPOS.includes(tipo) ? 'AND tipo = ?' : ''} ORDER BY n`).all(...[o, ...(tipo && TIPOS.includes(tipo) ? [tipo] : [])]);
    corte = corte.filter((l) => l.ordem !== o).concat(conta ? resto.filter((l) => l.de === conta || l.para === conta) : resto);
  }
  return {
    lidoAteBloco: Number(lerEstado(CHAVE, '0')),
    chainId: config.chainId,
    contrato: config.contrato,
    pool: POOL,
    totais,
    detentores,
    lista: corte.map((l) => {
      const x = { tx: l.tx, bloco: l.bloco, quando: l.quando, tipo: l.tipo, de: l.de, para: l.para, valor: l.valor, eth: l.eth };
      if (l.tipo === 'queima') {
        const m = qMensagem.get(l.tx);
        const a = m ? null : qApelido.get(l.tx);
        if (m) x.motivo = { mensagem: m.oculta ? null : m.bloco };
        else if (a) x.motivo = { apelido: a.oculto ? null : a.nome };
      }
      return x;
    }),
    proxima: temMais && corte.length ? corte[corte.length - 1].ordem : null,
  };
}
