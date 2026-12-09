import { emissaoAte, recompensaDoBloco, MAXIMO } from '../../comum/curva.js';
import { $, inteiro, formatarGrao, t, LOCALE, estado } from './util.js';

// resumo publicado do segredo do desafio (regra nova: desafio com bloco da Base)
estado().then((e) => {
  const c = e.regras?.desafio?.compromissoDoSegredo;
  for (const el of document.querySelectorAll('[data-compromisso]')) el.textContent = c || t('(ainda não ligado)', '(not enabled yet)');
}).catch(() => {});

const POR_ANO = 525_600;
const ANOS = 16;
const svg = $('grafico-curva');
const NS = 'http://www.w3.org/2000/svg';
const W = 640, H = 260, M = { e: 52, d: 52, t: 14, b: 34 };
const x = (ano) => M.e + (ano / ANOS) * (W - M.e - M.d);
const yTotal = (v) => H - M.b - (v / 10) * (H - M.t - M.b);
const r0 = Number(recompensaDoBloco(1) / 10n ** 18n);
const yRec = (v) => H - M.b - (v / r0) * (H - M.t - M.b);

function add(tag, attrs, texto) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (texto) e.textContent = texto;
  svg.append(e);
  return e;
}
const cor = getComputedStyle(document.documentElement);
const ouro = cor.getPropertyValue('--ouro').trim() || '#b7791f';
const suave = cor.getPropertyValue('--suave').trim() || '#6f6252';
const borda = cor.getPropertyValue('--borda').trim() || '#e8dfcf';

for (let g = 0; g <= 10; g += 2.5) {
  add('line', { x1: M.e, x2: W - M.d, y1: yTotal(g), y2: yTotal(g), stroke: borda });
  add('text', { x: M.e - 6, y: yTotal(g) + 4, 'text-anchor': 'end', 'font-size': 11, fill: suave }, g + t(' bi', ' bn'));
  add('text', { x: W - M.d + 6, y: yTotal(g) + 4, 'font-size': 11, fill: suave }, Math.round((g / 10) * r0).toLocaleString(LOCALE));
}
for (let a = 0; a <= ANOS; a += 2) add('text', { x: x(a), y: H - 12, 'text-anchor': 'middle', 'font-size': 11, fill: suave }, a + t(' anos', ' years'));

let dT = '', dR = '';
for (let i = 0; i <= 160; i++) {
  const ano = (i / 160) * ANOS;
  const n = Math.round(ano * POR_ANO);
  const tot = Number(emissaoAte(n) / 10n ** 15n) / 1e12; // bilhões
  const rec = Number(recompensaDoBloco(Math.max(1, n)) / 10n ** 15n) / 1e3;
  dT += (i ? 'L' : 'M') + x(ano).toFixed(1) + ',' + yTotal(tot).toFixed(1);
  dR += (i ? 'L' : 'M') + x(ano).toFixed(1) + ',' + yRec(rec).toFixed(1);
}
add('path', { d: dT, fill: 'none', stroke: ouro, 'stroke-width': 2.5 });
add('path', { d: dR, fill: 'none', stroke: suave, 'stroke-width': 1.8, 'stroke-dasharray': '5 4' });
add('text', { x: M.e - 6, y: M.t - 2, 'text-anchor': 'end', 'font-size': 10, fill: suave }, 'total');
add('text', { x: W - M.d + 6, y: M.t - 2, 'font-size': 10, fill: suave }, t('por bloco', 'per block'));

const linhas = [[1, t('início', 'start')], [525_600, t('1 ano', '1 year')], [1_051_200, t('2 anos', '2 years')], [2_102_400, t('4 anos', '4 years')], [5_256_000, t('10 anos', '10 years')], [10_512_000, t('20 anos', '20 years')], [31_536_000, t('60 anos', '60 years')]];
$('tabela-curva').replaceChildren(...linhas.map(([n, quando]) => {
  const tr = document.createElement('tr');
  for (const [v, c] of [[inteiro(n), ''], [quando, ''], [formatarGrao(recompensaDoBloco(n), 2) + ' GRAO', 'dir'], [formatarGrao(emissaoAte(n), 0) + ' (' + (Number((emissaoAte(n) * 10000n) / MAXIMO) / 100).toLocaleString(LOCALE) + '%)', 'dir']]) {
    const td = document.createElement('td'); td.textContent = v; if (c) td.className = c; tr.append(td);
  }
  return tr;
}));
