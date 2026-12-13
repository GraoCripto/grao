// Acompanha os saques (evento Sacado) e guarda no banco, para a página Saques listar todos.
// Mesmo jeito dos pagamentos (ver pagamentos.js): anda pela blockchain em pedaços de 200 blocos,
// desde o bloco em que o contrato foi publicado, com o próprio marcador de onde parou.
import { parseAbiItem, createPublicClient, http } from 'viem';
import { config } from './config.js';
import { FOLGA, lerEventos } from './eventos.js';
import { db, lerEstado, gravarEstado } from './db.js';
import { leitor as leitorPadrao } from './publicacao.js';

const leitor = config.rpcEventos && config.rpcEventos !== config.rpc
  ? createPublicClient({ transport: http(config.rpcEventos) })
  : leitorPadrao;

const EVENTO = parseAbiItem('event Sacado(address indexed conta, uint256 valor, uint256 total)');
const PEDACO = 200n;
const PEDACOS_POR_VEZ = 30;
const CHAVE = 'saques_lidos_ate';

db.exec(`
CREATE TABLE IF NOT EXISTS saques (
  tx TEXT NOT NULL,
  log INTEGER NOT NULL,
  bloco INTEGER NOT NULL,
  conta TEXT NOT NULL,
  valor TEXT NOT NULL,   -- quanto saiu neste saque
  total TEXT NOT NULL,   -- quanto a conta já sacou no total, depois deste saque
  quando INTEGER,        -- hora do bloco da rede (segundos)
  PRIMARY KEY (tx, log)
);
CREATE INDEX IF NOT EXISTS saques_conta ON saques (conta);
`);

const inserir = db.prepare('INSERT OR IGNORE INTO saques (tx, log, bloco, conta, valor, total, quando) VALUES (?, ?, ?, ?, ?, ?, ?)');
const gravarPedaco = db.transaction((linhas, ate) => {
  for (const l of linhas) inserir.run(...l);
  gravarEstado(CHAVE, ate.toString());
});

const ativo = Boolean(config.contrato && config.rpc);
let lendo = false;

/** Lê os próximos pedaços da blockchain. Devolve quantos saques novos encontrou. */
export async function acompanharSaques() {
  if (!ativo || lendo) return 0;
  lendo = true;
  let novos = 0;
  try {
    const topo = (await leitor.getBlockNumber()) - FOLGA;
    let de = BigInt(lerEstado(CHAVE, String(BigInt(config.desdeBloco || 0) - 1n))) + 1n;
    if (de < 0n) de = 0n;
    for (let i = 0; i < PEDACOS_POR_VEZ && de <= topo; i++) {
      const ate = de + PEDACO - 1n < topo ? de + PEDACO - 1n : topo;
      const logs = await lerEventos(leitor, { address: config.contrato, event: EVENTO, fromBlock: de, toBlock: ate });
      const horas = new Map();
      for (const l of logs) if (!horas.has(l.blockNumber)) horas.set(l.blockNumber, Number((await leitor.getBlock({ blockNumber: l.blockNumber })).timestamp));
      gravarPedaco(logs.map((l) => [l.transactionHash.toLowerCase(), l.logIndex, Number(l.blockNumber), l.args.conta.toLowerCase(),
        l.args.valor.toString(), l.args.total.toString(), horas.get(l.blockNumber)]), ate);
      novos += logs.length;
      de = ate + 1n;
    }
  } finally {
    lendo = false;
  }
  return novos;
}

const qTodos = db.prepare('SELECT * FROM saques ORDER BY bloco DESC, log DESC LIMIT ?');
const qDaConta = db.prepare('SELECT * FROM saques WHERE conta = ? ORDER BY bloco DESC, log DESC LIMIT ?');
const qResumo = db.prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT conta) AS contas FROM saques');
const qValores = db.prepare('SELECT valor FROM saques');

/** Resposta de /api/saques: totais e a lista (do mais novo ao mais antigo). */
export function resumoSaques({ limite = 200, conta = null } = {}) {
  const lim = Math.min(1000, Math.max(1, limite));
  const { n, contas } = qResumo.get();
  let soma = 0n;
  for (const { valor } of qValores.all()) soma += BigInt(valor);
  return {
    sacado: soma.toString(),
    saques: n,
    contas,
    lidoAteBloco: Number(lerEstado(CHAVE, '0')),
    chainId: config.chainId,
    lista: (conta ? qDaConta.all(conta, lim) : qTodos.all(lim)).map((s) => ({ conta: s.conta, valor: s.valor, total: s.total, tx: s.tx, bloco: s.bloco, quando: s.quando })),
  };
}
