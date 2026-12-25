// Histórico de preço da pool ETH/GRAO (Uniswap v4, Base), para o gráfico da página Trocar.
//
// - começo: o preço com que a pool foi criada (evento Initialize do PoolManager), lido uma vez e guardado
// - cada troca: o preço da pool logo depois dela (sqrtPriceX96 do evento Swap), guardado na coluna
//   `preco` do livro. Troca que entrou no livro sem preço é completada aqui pelo recibo da transação.
// - agora: o preço atual de mercado.js
// Preço = quantos GRAO 1 ETH compra (as duas moedas têm 18 casas).
import { parseAbiItem, decodeEventLog } from 'viem';
import { db, lerEstado, gravarEstado } from './db.js';
import { lerEventos } from './eventos.js';
import { POOL, leitorEventos as leitor } from './livro.js'; // mesma RPC de eventos do livro (a padrão recusa getLogs com 429)
import { POOL_ID, mercado } from './mercado.js';

const SWAP = parseAbiItem('event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)');
const INIT = parseAbiItem('event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)');
const DESLIGADO = process.env.MERCADO === 'desligado';
const CHAVE_INICIO = 'pool_inicio';

if (!db.prepare('PRAGMA table_info(livro)').all().some((c) => c.name === 'preco')) db.exec('ALTER TABLE livro ADD COLUMN preco REAL');

export const precoDoSqrt = (s) => { const r = Number(s) / 2 ** 96; return r * r; };

/** Preço da pool depois da última troca desta pool numa lista de eventos Swap já decodificados. */
export function precoDepois(trocas) {
  const daPool = (trocas || []).filter((s) => String(s.id).toLowerCase() === POOL_ID);
  return daPool.length ? precoDoSqrt(daPool[daPool.length - 1].sqrtPriceX96) : null;
}

const qSemPreco = db.prepare("SELECT DISTINCT tx FROM livro WHERE tipo IN ('compra','venda') AND preco IS NULL LIMIT 20");
const qPorPreco = db.prepare("UPDATE livro SET preco = ? WHERE tx = ? AND tipo IN ('compra','venda')");
const qPrimeiraLiquidez = db.prepare("SELECT MIN(bloco) AS b, MIN(quando) AS q FROM livro WHERE tipo = 'liquidez-entrou'");

let proximaBusca = 0;

/** Completa o preço das trocas que ficaram sem ele, e acha o preço de criação da pool (uma vez só). */
export async function completarPool() {
  if (DESLIGADO) return;
  for (const { tx } of qSemPreco.all()) {
    const rec = await leitor.getTransactionReceipt({ hash: tx });
    const trocas = [];
    for (const l of rec.logs) {
      if (l.address.toLowerCase() !== POOL) continue;
      try { trocas.push(decodeEventLog({ abi: [SWAP], data: l.data, topics: l.topics }).args); } catch { /* outro evento */ }
    }
    // sem troca desta pool no recibo (não deveria acontecer): marca -1 para não ler de novo
    qPorPreco.run(precoDepois(trocas) || -1, tx);
  }
  if (!lerEstado(CHAVE_INICIO, '') && Date.now() >= proximaBusca) {
    proximaBusca = Date.now() + 10 * 60_000; // se falhar ou não achar, tenta de novo só daqui a 10 minutos
    const pl = qPrimeiraLiquidez.get();
    if (pl?.b == null) return;
    // a pool é criada antes (ou na mesma transação) da primeira liquidez: procura para trás
    let fim = BigInt(pl.b);
    for (let k = 0; k < 50; k++) {
      const de = fim - 1999n;
      const logs = await lerEventos(leitor, { address: POOL, event: INIT, args: { id: POOL_ID }, fromBlock: de, toBlock: fim });
      if (logs.length) {
        const b = await leitor.getBlock({ blockNumber: logs[0].blockNumber });
        gravarEstado(CHAVE_INICIO, JSON.stringify({ quando: Number(b.timestamp), graoPorEth: precoDoSqrt(logs[0].args.sqrtPriceX96) }));
        return;
      }
      fim = de - 1n;
    }
  }
}

const qTrocas = db.prepare("SELECT tx, quando, tipo, valor, eth, preco FROM livro WHERE tipo IN ('compra','venda') ORDER BY ordem DESC, n ASC LIMIT 500");

/** Resposta de /api/pool. */
export async function historicoPool() {
  const m = await mercado();
  let inicio = null;
  try { inicio = JSON.parse(lerEstado(CHAVE_INICIO, 'null')); } catch { /* vazio */ }
  const trocas = qTrocas.all().reverse().map((l) => ({
    tx: l.tx, quando: l.quando, tipo: l.tipo, grao: l.valor, eth: l.eth, graoPorEth: l.preco > 0 ? l.preco : null,
  }));
  return {
    poolId: POOL_ID,
    inicio,
    trocas,
    agora: m.graoPorEth ? { quando: m.atualizadoEm, graoPorEth: m.graoPorEth } : null,
    ethUsd: m.ethUsd, usdBrl: m.usdBrl,
    naPool: m.naPool,
  };
}
