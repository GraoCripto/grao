// Fazenda do Grão: regras do jogo, usadas pelo servidor (que decide tudo) e pela página (que só mostra).
//
// Um café é descrito por quatro números, "cor.forma.folha.pinta" (ex.: "0.0.0.0" é o Arábica).
// São 12 × 4 × 5 × 4 = 960 cafés possíveis; quem cria um que ninguém tinha criado dá o nome a ele.
import { keccak256, toBytes, encodeFunctionData } from 'viem';
import { ABI_PAGAR } from './mensagem.js';

export const N_COR = 12, N_FORMA = 4, N_FOLHA = 5, N_PINTA = 4;
export const TOTAL_CAFES = N_COR * N_FORMA * N_FOLHA * N_PINTA;
export const ARABICA = '0.0.0.0'; // semente grátis, nunca acaba
export const BOURBON = '2.0.0.0';

/** "c.f.l.p" → [c, f, l, p], ou null se não for um café. */
export function genesDe(id) {
  const m = /^(\d{1,2})\.(\d)\.(\d)\.(\d)$/.exec(String(id ?? ''));
  if (!m) return null;
  const g = m.slice(1).map(Number);
  return g[0] < N_COR && g[1] < N_FORMA && g[2] < N_FOLHA && g[3] < N_PINTA && g.join('.') === id ? g : null;
}
export const raridade = (id) => { const [c, f, l, p] = genesDe(id); return f + l + p + (c % 2); }; // 0 a 11
export const classe = (id) => { const r = raridade(id); return r >= 8 ? 3 : r >= 5 ? 2 : r >= 2 ? 1 : 0; }; // comum, incomum, raro, lendário

export const HORA = 3600;
export const duracao = (id) => (6 + raridade(id)) * HORA; // seca, sem adubo
export const sacasDe = (id) => 3 + 2 * raridade(id);
export const REGA_S = 3 * HORA; // regado, cresce em dobro durante esse tempo (na beira do rio, o dobro disso)
export const ADUBO_S = 2 * HORA; // cada adubo adianta isso
export const BLOCOS_POR_ADUBO = 30;
export const ADUBO_MAX = 20;
export const SACAS_CRUZAR = 5;
export const custoLote = (n) => 3 * n; // n = lotes que já tem. Não há limite: só fica mais caro
export const LOTES_TETO = 3000; // trava técnica, muito além do que dá para jogar
export const PRESENTES_DIA = 5, AJUDAS_DIA = 10, AJUDA_PLANTAS = 20;
export const PREMIO_META = 3; // adubos para quem ajudou a bater a meta da semana

/**
 * Anda com a planta até `agora`. l = { c: café, falta: segundos, ult: última conta, agua: molhada até }.
 * Molhada, cada segundo vale dois.
 */
export function crescer(l, agora) {
  const dt = Math.max(0, agora - l.ult);
  const molhada = Math.max(0, Math.min(agora, l.agua || 0) - l.ult);
  return { ...l, falta: Math.max(0, l.falta - dt - molhada), ult: Math.max(agora, l.ult) };
}
/** Segundos de relógio até ficar pronta, se ninguém mexer mais. */
export function esperaDe(l, agora) {
  const molhada = Math.max(0, (l.agua || 0) - agora);
  return l.falta <= molhada * 2 ? Math.ceil(l.falta / 2) : l.falta - molhada;
}

/** Cruza dois cafés. sorte() devolve um número de 0 a 1 (no servidor, sorteio de verdade). */
export function cruzar(a, b, sorte) {
  const x = genesDe(a), y = genesDe(b);
  // cor: de um dos pais, a do meio do caminho entre as duas (círculo de 12 cores) ou uma vizinha
  let cor;
  const s = sorte();
  if (s < 0.3) cor = x[0];
  else if (s < 0.6) cor = y[0];
  else if (s < 0.9) {
    let d = (y[0] - x[0] + N_COR) % N_COR;
    if (d > N_COR / 2) d -= N_COR;
    const meio = d / 2;
    cor = x[0] + (sorte() < 0.5 ? Math.floor(meio) : Math.ceil(meio));
  } else cor = (sorte() < 0.5 ? x : y)[0] + (sorte() < 0.5 ? 1 : -1);
  cor = (cor + N_COR) % N_COR;
  // o resto: de um dos pais; às vezes a planta sai um degrau mais rara, às vezes um menos
  const resto = [[1, N_FORMA], [2, N_FOLHA], [3, N_PINTA]].map(([i, n]) => {
    const r = sorte();
    if (r < 0.4) return x[i];
    if (r < 0.8) return y[i];
    if (r < 0.93) return Math.min(n - 1, Math.max(x[i], y[i]) + 1);
    return Math.max(0, Math.min(x[i], y[i]) - 1);
  });
  return [cor, ...resto].join('.');
}

// ------------------------------------------------------------------ o mapa
// Quadradinhos (x, y). A sede vai de 0 a T−1 nos dois lados e cresce sem parar. Do outro lado do zero ficam
// três áreas com 8 de fundo, que a pessoa abre jogando: morro (y < 0), beira do rio (x < 0) e pomar (os dois).
export const TERRENO_INICIO = 12, TERRENO_PASSO = 4, TERRENO_TETO = 120, FAIXA = 8;
export const custoTerreno = (T) => 5 * T;
export const ZONAS = { morro: { sacas: 80 }, rio: { sacas: 120, descobertas: 5 }, pomar: { sacas: 60 } };
export function zonaDe(x, y, T) {
  if (x < -FAIXA || y < -FAIXA || x >= T || y >= T) return null;
  return x >= 0 ? (y >= 0 ? 'sede' : 'morro') : y >= 0 ? 'rio' : 'pomar';
}
/** Canto da área (para a página desenhar): [x0, y0, x1, y1]. */
export const cantos = (zona, T) => ({ sede: [0, 0, T, T], morro: [0, -FAIXA, T, 0], rio: [-FAIXA, 0, 0, T], pomar: [-FAIXA, -FAIXA, 0, 0] })[zona];

// O que se põe no mapa. t: lado em quadradinhos. rende: sacas por dia, para colher como o café (no pomar, o
// dobro). moeda 'grao' é só enfeite: nada que faça a fazenda crescer se compra com GRAO, fora o adubo.
export const COISAS = {
  galinha: { t: 1, preco: 25, rende: 2 }, laranjeira: { t: 1, preco: 40, rende: 3 }, mangueira: { t: 1, preco: 60, rende: 5, nivel: 3 }, vaca: { t: 1, preco: 80, rende: 6, nivel: 4 },
  terreiro: { t: 3, preco: 50, nivel: 3, unico: true },
  caminho: { t: 1, preco: 1, piso: true }, cerca: { t: 1, preco: 2 }, flores: { t: 1, preco: 3 }, arvore: { t: 1, preco: 5 }, banco: { t: 1, preco: 10 }, espantalho: { t: 1, preco: 15 }, poco: { t: 1, preco: 30, nivel: 2 },
  ipe: { t: 1, preco: 4000, moeda: 'grao' }, lago: { t: 3, preco: 8000, moeda: 'grao', piso: true }, trator: { t: 2, preco: 12000, moeda: 'grao' },
  ipebranco: { t: 1, preco: 6000, moeda: 'grao', estacao: 'florada' }, carroca: { t: 2, preco: 6000, moeda: 'grao', estacao: 'colheita' },
  fogueira: { t: 1, preco: 6000, moeda: 'grao', estacao: 'seca' }, catavento: { t: 1, preco: 6000, moeda: 'grao', estacao: 'chuva' },
  arvoremina: { t: 1 }, // cresce com os dias de mineração; já vem na fazenda
};
export const DIA = 86400;
/** Preço da próxima. O que rende fica mais caro a cada compra; enfeite não. */
export const precoDe = (id, tem) => { const c = COISAS[id]; return c.rende ? Math.round(c.preco * (1 + tem / 5)) : c.preco; };
export const ADUBO_LOJA = { preco: 1000, qtd: 3 };

export const CASA_T = 4, CASA_CUSTO = [40, 120, 300, 700]; // do nível 1 para o 2, 3, 4 e 5
export const PINTURA = 10, N_TINTAS = 8;
export const TORRA_S = 4 * HORA; // no terreiro: entram sacas, saem 50% a mais
export const torraMax = (lotes) => 5 * lotes;
export const torrado = (n) => n + Math.floor(n / 2);
export const nivelDe = (colheitas) => 1 + Math.floor(Math.sqrt(colheitas / 3));
export const colheitasDoNivel = (n) => 3 * (n - 1) ** 2;
/** Sacas de um pé colhido em (x, y): no morro, os raros e lendários rendem 30% a mais. */
export const sacasEm = (id, zona) => (zona === 'morro' && classe(id) >= 2 ? Math.ceil(sacasDe(id) * 1.3) : sacasDe(id));
export const regaEm = (zona) => (zona === 'rio' ? 2 * REGA_S : REGA_S);

/** Tudo o que ocupa o mapa: [{ tipo: 'casa'|'lote'|'coisa', o, x, y, t }]. */
export const objetos = (e) => [{ tipo: 'casa', o: e.casa, x: e.casa.x, y: e.casa.y, t: CASA_T }, ...e.lotes.map((o) => ({ tipo: 'lote', o, x: o.x, y: o.y, t: 1 })), ...e.coisas.map((o) => ({ tipo: 'coisa', o, x: o.x, y: o.y, t: COISAS[o.id].t }))];
export const objetoEm = (e, x, y) => objetos(e).find((b) => x >= b.x && y >= b.y && x < b.x + b.t && y < b.y + b.t) || null;
/** Cabe algo de lado t em (x, y)? `menos` é o objeto que está sendo mudado de lugar. */
export function cabe(e, x, y, t, menos = null) {
  if (!Number.isInteger(x) || !Number.isInteger(y)) return false;
  for (const [a, b] of [[x, y], [x + t - 1, y], [x, y + t - 1], [x + t - 1, y + t - 1]]) { const z = zonaDe(a, b, e.T); if (!z || (z !== 'sede' && !e.zonas.includes(z))) return false; }
  return !objetos(e).some((b) => b.o !== menos && x < b.x + b.t && b.x < x + t && y < b.y + b.t && b.y < y + t);
}

// Quatro estações de 30 dias, uma depois da outra. O enfeite e a semente só são vendidos na sua estação.
export const DIAS_ESTACAO = 30;
export const ESTACOES = [
  { id: 'florada', semente: '10.2.1.0', enfeite: 'ipebranco' },
  { id: 'colheita', semente: '3.1.2.1', enfeite: 'carroca' },
  { id: 'seca', semente: '5.0.3.1', enfeite: 'fogueira' },
  { id: 'chuva', semente: '7.3.1.0', enfeite: 'catavento' },
];
export const PRECO_SEMENTE_ESTACAO = 3000, QTD_SEMENTE_ESTACAO = 2;
export function estacaoEm(agora, inicio) {
  const n = Math.max(0, Math.floor((agora - inicio) / (DIAS_ESTACAO * 86400)));
  return { ...ESTACOES[n % ESTACOES.length], numero: n + 1, acabaEm: inicio + (n + 1) * DIAS_ESTACAO * 86400 };
}

// semanas de segunda a domingo, no horário de Brasília (UTC−3)
const SEGUNDA = 4 * 86400 + 3 * HORA; // 05/01/1970 00:00 em Brasília
export const semanaDe = (agora) => Math.floor((agora - SEGUNDA) / (7 * 86400));
export const fimDaSemana = (s) => SEGUNDA + (s + 1) * 7 * 86400;
export const diaDe = (agora) => Math.floor((agora - 3 * HORA) / 86400);
export const OBRAS = 8; // construções da vila; depois da última, a vila recomeça maior

// ------------------------------------------------------------------ recarga: queima de GRAO
export const RECARGAS = [5000, 20000, 100000];
export const refDaFazenda = (conta) => keccak256(toBytes('GRAO-FAZENDA:' + conta.toLowerCase()));
const ZERO = '0x0000000000000000000000000000000000000000';
/** Dados de pagar() com 100% de queima e o código do pedido. valor em wei. */
export const dadosDaQueima = (ref, valor) => encodeFunctionData({ abi: ABI_PAGAR, functionName: 'pagar', args: [ZERO, BigInt(valor), 10_000, 0, ref] });
