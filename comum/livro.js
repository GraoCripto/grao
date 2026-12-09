// Livro do GRAO: como os Transfer de uma transação viram linhas (saque, compra, venda, queima...).
// Usado pelo servidor (servidor/src/livro.js) e pelos testes. Sem dependências.
export const ZERO = '0x0000000000000000000000000000000000000000';

/**
 * Transforma os Transfer de uma transação em linhas do livro.
 * `contrato` é o próprio token (o caixa dos mineradores); `pool` é o endereço onde fica o GRAO da pool;
 * `eventosPool` diz se a transação teve troca (Swap) ou mexeu na liquidez (ModifyLiquidity).
 */
export function linhasDaTransacao(transfers, { contrato, pool, temSaque = false, eventosPool = null }) {
  const delta = new Map();
  const ordemDe = new Map();
  for (const t of transfers) {
    for (const [a, s] of [[t.de, -1n], [t.para, 1n]]) {
      delta.set(a, (delta.get(a) || 0n) + s * t.valor);
      if (!ordemDe.has(a)) ordemDe.set(a, ordemDe.size);
    }
  }
  const pelaOrdem = (x, y) => ordemDe.get(x[0]) - ordemDe.get(y[0]);
  const saem = [...delta].filter(([, v]) => v < 0n).sort(pelaOrdem).map(([a, v]) => ({ a, v: -v }));
  const entram = [...delta].filter(([, v]) => v > 0n).sort(pelaOrdem).map(([a, v]) => ({ a, v }));
  // casa quem perdeu com quem ganhou, na ordem em que apareceram
  const fluxos = [];
  let i = 0, j = 0;
  while (i < saem.length && j < entram.length) {
    const v = saem[i].v < entram[j].v ? saem[i].v : entram[j].v;
    fluxos.push({ de: saem[i].a, para: entram[j].a, valor: v });
    saem[i].v -= v; entram[j].v -= v;
    if (saem[i].v === 0n) i++;
    if (entram[j].v === 0n) j++;
  }
  const linhas = [];
  for (const f of fluxos) {
    let tipo;
    if ((f.de === ZERO || f.de === contrato) && temSaque) tipo = 'saque';
    else if (f.para === ZERO) tipo = 'queima';
    else if (f.para === contrato) tipo = 'mineradores';
    else if (f.de === pool) tipo = eventosPool?.liquidez && !eventosPool.troca ? 'liquidez-saiu' : 'compra';
    else if (f.para === pool) tipo = eventosPool?.liquidez && !eventosPool.troca ? 'liquidez-entrou' : 'venda';
    else tipo = 'transferencia';
    const de = tipo === 'saque' ? contrato : f.de;
    // o saque pode vir em duas partes (caixa + criado): junta numa linha só
    const igual = linhas.find((l) => l.tipo === tipo && l.de === de && l.para === f.para);
    if (igual) igual.valor += f.valor;
    else linhas.push({ tipo, de, para: f.para, valor: f.valor, eth: null });
  }
  // ETH da troca: só quando a transação tem uma troca e o lado GRAO bate com o que entrou/saiu da pool
  if (eventosPool?.trocas?.length === 1) {
    const s = eventosPool.trocas[0];
    const abs = (x) => (x < 0n ? -x : x);
    for (const l of linhas) if ((l.tipo === 'compra' || l.tipo === 'venda') && abs(s.amount1) === l.valor) l.eth = abs(s.amount0);
  }
  return linhas;
}

