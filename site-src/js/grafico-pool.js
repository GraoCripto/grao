// Gráfico do preço da pool ETH/GRAO na página Trocar (dados de /api/pool).
// Linha em degraus: o preço só muda quando alguém troca. Começa no preço de criação da pool e termina
// no preço de agora. Valores em R$ (ou US$ no inglês) por 1 milhão de GRAO, com o ETH e o dólar de hoje.
// Fica escondido enquanto não houver nenhuma troca.
import { $, el, t, EN, LOCALE, pedir, formatarGrao, exploradorTx } from './util.js';

const NS = 'http://www.w3.org/2000/svg';
function svg(tag, props = {}, texto) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
  if (texto != null) e.textContent = texto;
  return e;
}

let dados = null;
let chainId = 8453;

const moeda = () => (EN ? 'USD' : 'BRL');
/** valor de 1 milhão de GRAO na moeda da página, ou em ETH se faltar a cotação */
function porMilhao(graoPorEth) {
  const eth = 1e6 / graoPorEth;
  if (!dados.ethUsd) return eth;
  const usd = eth * dados.ethUsd;
  return EN ? usd : dados.usdBrl ? usd * dados.usdBrl : null;
}
const temDinheiro = () => Boolean(dados.ethUsd && (EN || dados.usdBrl));
function dinheiro(v) {
  if (v == null) return '—';
  if (!temDinheiro()) return `${v.toLocaleString(LOCALE, { maximumSignificantDigits: 3 })} ETH`;
  const casas = v === 0 || v >= 100 ? 0 : v >= 1 ? 2 : 4;
  return v.toLocaleString(LOCALE, { style: 'currency', currency: moeda(), minimumFractionDigits: casas, maximumFractionDigits: casas });
}
const dataHora = (u) => new Date(u * 1000).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const diaCurto = (u) => new Date(u * 1000).toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit' });
const ethTxt = (wei) => (wei == null ? '—' : (Number(BigInt(wei)) / 1e18).toLocaleString(LOCALE, { maximumSignificantDigits: 3 }));

/** pontos (quando, preço) da linha: criação, cada troca com preço, agora */
function pontos() {
  const p = [];
  if (dados.inicio?.graoPorEth) p.push({ quando: dados.inicio.quando, v: porMilhao(dados.inicio.graoPorEth) });
  for (const x of dados.trocas) if (x.graoPorEth && x.quando) p.push({ quando: x.quando, v: porMilhao(x.graoPorEth), troca: x });
  const agora = Math.floor(Date.now() / 1000);
  const atual = dados.agora?.graoPorEth ? porMilhao(dados.agora.graoPorEth) : p[p.length - 1]?.v;
  if (p.length && atual != null) p.push({ quando: Math.max(agora, p[p.length - 1].quando), v: atual });
  return p.filter((x) => x.v != null && x.v > 0);
}

function desenhar() {
  const caixa = $('pg-grafico');
  const p = pontos();
  if (p.length < 2) { caixa.replaceChildren(); return; }
  const L = Math.max(280, Math.round(caixa.clientWidth) || 600), A = 220, topo = 14, base = 28, esq = 64, dir = 10;
  const t0 = p[0].quando, t1 = Math.max(p[p.length - 1].quando, t0 + 1);
  const vs = p.map((x) => x.v);
  let min = Math.min(...vs), max = Math.max(...vs);
  const log = max / min > 10; // preço que mudou muito: escala que mostra quedas e altas na mesma proporção
  if (log) { min /= 1.3; max *= 1.3; } else { min = 0; max *= 1.12; }
  const fy = (v) => (log ? (Math.log(v) - Math.log(min)) / (Math.log(max) - Math.log(min)) : (v - min) / (max - min));
  const X = (q) => esq + ((L - esq - dir) * (q - t0)) / (t1 - t0);
  const Y = (v) => A - base - (A - topo - base) * fy(v);

  const g = svg('svg', { viewBox: `0 0 ${L} ${A}`, role: 'img', 'aria-label': t('Gráfico do preço da pool', 'Pool price chart') });
  // linhas de referência com o valor
  const marcas = log
    ? [min * 1.3, Math.sqrt(min * max), max / 1.3]
    : [max / 1.12, max / 2.24, 0];
  for (const v of marcas) {
    const y = Y(Math.max(v, log ? min : 0)) + 0.5;
    g.append(svg('line', { class: 'pg-guia', x1: esq, x2: L - dir, y1: y, y2: y }));
    g.append(svg('text', { x: esq - 6, y: y + 4, 'text-anchor': 'end' }, dinheiro(v)));
  }
  // datas
  const nDatas = Math.max(2, Math.min(6, Math.floor((L - esq) / 90)));
  for (let i = 0; i < nDatas; i++) {
    const q = t0 + ((t1 - t0) * i) / (nDatas - 1);
    g.append(svg('text', { x: X(q), y: A - 8, 'text-anchor': i === 0 ? 'start' : i === nDatas - 1 ? 'end' : 'middle' }, diaCurto(q)));
  }
  // degraus
  let d = `M${X(p[0].quando)},${Y(p[0].v)}`;
  for (let i = 1; i < p.length; i++) d += ` H${X(p[i].quando)} V${Y(p[i].v)}`;
  g.append(svg('path', { class: 'pg-linha', d }));
  // trocas
  for (const x of p) {
    if (!x.troca) continue;
    const c = svg('circle', { class: `pg-ponto ${x.troca.tipo}`, cx: X(x.quando), cy: Y(x.v), r: 4.5 });
    c.append(svg('title', {}, `${dataHora(x.quando)} — ${x.troca.tipo === 'compra' ? t('compra de', 'bought') : t('venda de', 'sold')} ${formatarGrao(x.troca.grao, 0)} GRAO; ${t('preço depois', 'price after')}: ${dinheiro(x.v)}`));
    g.append(c);
  }
  const fim = p[p.length - 1];
  g.append(svg('circle', { class: 'pg-agora', cx: X(fim.quando), cy: Y(fim.v), r: 3.5 }));
  caixa.replaceChildren(g);
}

function mostrar() {
  const p = pontos();
  const atual = p[p.length - 1]?.v;
  $('pg-preco').textContent = dinheiro(atual);
  const ini = dados.inicio?.graoPorEth ? porMilhao(dados.inicio.graoPorEth) : null;
  if (ini && atual) {
    const pct = ((atual - ini) / ini) * 100;
    $('pg-variacao').textContent = `${pct >= 0 ? '+' : '−'}${Math.abs(pct).toLocaleString(LOCALE, { maximumFractionDigits: 1 })}% ${t('desde a criação da pool', 'since the pool was created')} (${diaCurto(dados.inicio.quando)})`;
    $('pg-variacao').className = pct >= 0 ? 'ok' : 'erro-texto';
  }
  const ult = dados.trocas.slice(-10).reverse();
  $('pg-lista').replaceChildren(...ult.map((x) => el('tr', {},
    el('td', {}, x.quando ? dataHora(x.quando) : '—'),
    el('td', { class: x.tipo === 'compra' ? 'ok' : 'erro-texto' }, x.tipo === 'compra' ? t('Compra', 'Buy') : t('Venda', 'Sell')),
    el('td', { class: 'dir' }, formatarGrao(x.grao, 0)),
    el('td', { class: 'dir' }, ethTxt(x.eth)),
    el('td', { class: 'dir' }, x.graoPorEth ? dinheiro(porMilhao(x.graoPorEth)) : '—'),
    el('td', {}, el('a', { href: exploradorTx(chainId, x.tx), rel: 'noopener' }, t('ver', 'view'))),
  )));
  $('pg-total').textContent = dados.trocas.length === 1
    ? t('1 troca até agora.', '1 swap so far.')
    : t(`${dados.trocas.length.toLocaleString(LOCALE)} trocas até agora.`, `${dados.trocas.length.toLocaleString(LOCALE)} swaps so far.`);
  $('pg-nota').textContent = temDinheiro()
    ? t('Quanto vale 1 milhão de GRAO na pool, em reais, com o ETH e o dólar de hoje. O preço só muda quando alguém compra ou vende. Cada ponto é uma troca.',
      'What 1 million GRAO is worth in the pool, in US dollars, at today\'s ETH price. The price only moves when someone buys or sells. Each dot is a swap.')
    : t('Quanto vale 1 milhão de GRAO na pool, em ETH. O preço só muda quando alguém compra ou vende. Cada ponto é uma troca.',
      'What 1 million GRAO is worth in the pool, in ETH. The price only moves when someone buys or sells. Each dot is a swap.');
  $('pg-gecko').href = `https://www.geckoterminal.com/base/pools/${dados.poolId}`;
  $('pg-caixa').classList.remove('oculto');
  desenhar();
}

export async function iniciarGraficoPool(rede) {
  if (!$('pg-caixa')) return;
  if (rede) chainId = rede;
  try { dados = await pedir('/api/pool'); } catch { return; }
  if (!dados?.trocas?.length) return; // sem nenhuma troca: nada a mostrar
  mostrar();
  let largura = $('pg-grafico').clientWidth;
  window.addEventListener('resize', () => {
    const w = $('pg-grafico').clientWidth;
    if (w !== largura) { largura = w; desenhar(); }
  });
}
