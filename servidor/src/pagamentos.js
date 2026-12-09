// Acompanha os pagamentos com GRAO (evento Pago) e guarda no banco.
//
// Por que não consultar a blockchain na hora: as RPCs públicas da Base só deixam buscar eventos
// num intervalo de 200 blocos (uns 7 minutos). Então o servidor anda pela blockchain em pedaços
// de até 200 blocos, desde o bloco em que o contrato foi publicado, e a consulta de um pedido
// (/api/pagamento/<ref>) vira uma busca local, instantânea.
import { parseAbiItem, createPublicClient, http } from 'viem';
import { config } from './config.js';
import { db, lerEstado, gravarEstado } from './db.js';
import { leitor as leitorPadrao } from './publicacao.js';

const leitor = config.rpcEventos && config.rpcEventos !== config.rpc
  ? createPublicClient({ transport: http(config.rpcEventos) })
  : leitorPadrao;

const EVENTO = parseAbiItem('event Pago(address indexed pagador, address indexed recebedor, bytes32 indexed ref, uint256 valor, uint256 paraRecebedor, uint256 queimado, uint256 paraMineradores)');
const PEDACO = 200n; // blocos por consulta (limite das RPCs públicas: intervalo de 200)
const PEDACOS_POR_VEZ = 30; // para não martelar a RPC quando estiver atrasado
const CONFIRMACOES = 5n; // não lê os últimos blocos, que ainda podem mudar (auditoria M7: era 2)
const CHAVE = 'pagamentos_lidos_ate';

db.exec(`
CREATE TABLE IF NOT EXISTS pagamentos (
  tx TEXT NOT NULL,
  log INTEGER NOT NULL,
  bloco INTEGER NOT NULL,
  ref TEXT NOT NULL,
  pagador TEXT NOT NULL,
  recebedor TEXT NOT NULL,
  valor TEXT NOT NULL,
  para_recebedor TEXT NOT NULL,
  queimado TEXT NOT NULL,
  para_mineradores TEXT NOT NULL,
  PRIMARY KEY (tx, log)
);
CREATE INDEX IF NOT EXISTS pagamentos_ref ON pagamentos (ref);
`);

const inserir = db.prepare(`INSERT OR IGNORE INTO pagamentos (tx, log, bloco, ref, pagador, recebedor, valor, para_recebedor, queimado, para_mineradores)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const porRef = db.prepare('SELECT * FROM pagamentos WHERE ref = ? ORDER BY bloco, log');
const gravarPedaco = db.transaction((logs, ate) => {
  for (const l of logs) {
    inserir.run(l.transactionHash, l.logIndex, Number(l.blockNumber), l.args.ref.toLowerCase(), l.args.pagador.toLowerCase(), l.args.recebedor.toLowerCase(),
      l.args.valor.toString(), l.args.paraRecebedor.toString(), l.args.queimado.toString(), l.args.paraMineradores.toString());
  }
  gravarEstado(CHAVE, ate.toString());
});

const ativo = Boolean(config.contrato && config.rpc);
let lendo = false;

/** Lê os próximos pedaços da blockchain. Devolve quantos pagamentos novos encontrou. */
export async function acompanharPagamentos() {
  if (!ativo || lendo) return 0;
  lendo = true;
  let novos = 0;
  try {
    const topo = (await leitor.getBlockNumber()) - CONFIRMACOES;
    let de = BigInt(lerEstado(CHAVE, String(BigInt(config.desdeBloco || 0) - 1n))) + 1n;
    for (let i = 0; i < PEDACOS_POR_VEZ && de <= topo; i++) {
      const ate = de + PEDACO - 1n < topo ? de + PEDACO - 1n : topo;
      const logs = await leitor.getLogs({ address: config.contrato, event: EVENTO, fromBlock: de, toBlock: ate });
      gravarPedaco(logs, ate);
      novos += logs.length;
      de = ate + 1n;
    }
  } finally {
    lendo = false;
  }
  return novos;
}

/** Até que bloco da rede os pagamentos já foram lidos (para o site saber se pode esperar mais). */
export function lidosAte() {
  return Number(lerEstado(CHAVE, '0'));
}

/**
 * Pagamentos feitos com GRAO para um pedido (`ref` = bytes32). O site que vende confere
 * se o recebedor e a divisão são os combinados antes de liberar o pedido.
 */
export function pagamentosDoPedido(ref) {
  return porRef.all(ref.toLowerCase()).map((p) => ({
    pagador: p.pagador,
    recebedor: p.recebedor,
    valor: p.valor,
    paraRecebedor: p.para_recebedor,
    queimado: p.queimado,
    paraMineradores: p.para_mineradores,
    tx: p.tx,
    bloco: String(p.bloco),
  }));
}
