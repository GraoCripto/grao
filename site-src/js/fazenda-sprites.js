// Os objetos do mapa da Fazenda: cada um é um SVG com o chão no ponto 0,0 (meio do espaço que ocupa).
// Quadradinho = losango de 100 × 50. Só entram números e códigos nossos, nenhum texto de fora.
import { planta } from './fazenda-desenho.js';
import { COISAS } from '../../comum/fazenda.js';

export const LARG = 50, ALT = 25; // metade do losango
/** Mapa → desenho. u e v podem ser quebrados; z é a altura. */
export const ponto = (u, v, z = 0) => [(u - v) * LARG, (u + v) * ALT - z];
const P = (u, v, z) => ponto(u, v, z).map((n) => n.toFixed(1)).join(' ');
const face = (pts, cor, mais = '') => `<path d="M${pts.map((p) => P(...p)).join('L')}z" fill="${cor}"${mais}/>`;
const sombra = (rx, ry = rx * 0.35) => `<ellipse rx="${rx}" ry="${ry}" fill="#0003"/>`;
/** Escurece (k < 1) ou clareia uma cor #rrggbb. */
const tom = (cor, k) => '#' + [1, 3, 5].map((i) => Math.max(0, Math.min(255, Math.round(parseInt(cor.slice(i, i + 2), 16) * k))).toString(16).padStart(2, '0')).join('');

const AGUA = '<ellipse rx="138" ry="66" fill="#6a9a45"/><ellipse cy="-3" rx="126" ry="58" fill="#3fa7d6"/><path d="M-84-14q40-22 92-19M-20 34q56 6 92-14" stroke="#bdeaf8" stroke-width="5" fill="none" stroke-linecap="round"/>';
const PLANTAS = '<g fill="#4fa04a"><ellipse cx="72" cy="-22" rx="15" ry="6"/><ellipse cx="50" cy="-34" rx="11" ry="4.5"/></g><circle cx="72" cy="-26" r="5" fill="#ff8fb8"/>';
const PATO = '<g transform="translate(-610 -574)"><path d="M588 556q2 16 24 16t28-20q-12 6-18 0 4-20-9-20-12 0-9 18-8 8-16 6z" fill="#fff"/><path d="M600 538l-13 4 13 3z" fill="#ff8c1a"/><circle cx="608" cy="538" r="2" fill="#222"/></g>'; // o ponto 0,0 é a linha da água
export const TINTAS = {
  parede: ['#fff3da', '#ffffff', '#f7c9b5', '#f6d76b', '#b9dcf0', '#c4e3b4', '#e3cdf0', '#e58a6a'],
  telhado: ['#c8452e', '#7a4a2c', '#2c6e8f', '#2f7d62', '#5a5f6e', '#d98a2b', '#8a4aa0', '#d4588a'],
  porta: ['#2c6e8f', '#7a4524', '#2f7d32', '#c3271b', '#f0b429', '#5b3a8a', '#ffffff', '#33363f'],
};
/** Bloco de casa: cantos em quadradinhos, altura h, telhado de duas águas com r de altura (0 = laje). */
function bloco([u0, v0, u1, v1], h, r, par, tel) {
  const o = 0.14, vm = (v0 + v1) / 2, d = r * 2 * o / (v1 - v0);
  let s = face([[u0, v1, 0], [u1, v1, 0], [u1, v1, h], [u0, v1, h]], par) + face([[u1, v0, 0], [u1, v1, 0], [u1, v1, h], [u1, v0, h]], tom(par, 0.84));
  if (!r) return s + face([[u0, v0, h], [u1, v0, h], [u1, v1, h], [u0, v1, h]], tel);
  s += face([[u1, v0, h], [u1, v1, h], [u1, vm, h + r]], tom(par, 0.84));
  s += face([[u0 - o, v0 - o, h - d], [u1 + o, v0 - o, h - d], [u1 + o, vm, h + r], [u0 - o, vm, h + r]], tom(tel, 0.68));
  return s + face([[u0 - o, v1 + o, h - d], [u1 + o, v1 + o, h - d], [u1 + o, vm, h + r], [u0 - o, vm, h + r]], tel) + face([[u0 - o, v1 + o, h - d], [u1 + o, v1 + o, h - d], [u1 + o, v1 + o, h - d - 5], [u0 - o, v1 + o, h - d - 5]], tom(tel, 0.78));
}
const VIDRO = ' stroke="#fff" stroke-width="3"';
const janelaE = (v, u, z, l = 0.42, a = 24) => face([[u, v, z], [u + l, v, z], [u + l, v, z + a], [u, v, z + a]], '#8fd3e8', VIDRO); // parede da esquerda
const janelaD = (u, v, z, l = 0.42, a = 24) => face([[u, v, z], [u, v + l, z], [u, v + l, z + a], [u, v, z + a]], '#76bdd4', VIDRO); // parede da direita
const portaE = (v, u, cor, l = 0.46, a = 44) => face([[u, v, 0], [u + l, v, 0], [u + l, v, a], [u, v, a]], cor, ' stroke="#fff" stroke-width="2.5"') + (() => { const [x, y] = ponto(u + l * 0.8, v, a * 0.45); return `<circle cx="${x}" cy="${y}" r="2.2" fill="#ffc93c"/>`; })();

/** Casa de nível 1 a 5, com as cores escolhidas (índices de TINTAS). */
export function casa({ nivel, parede, telhado, porta }) {
  const p = TINTAS.parede[parede], t = TINTAS.telhado[telhado], d = TINTAS.porta[porta];
  let s = face([[-1.95, -1.95], [1.95, -1.95], [1.95, 1.95], [-1.95, 1.95]], nivel >= 4 ? '#d9cdb4' : '#0000', '') ;
  if (nivel === 1) s += face([[-1, -0.7], [1.2, -0.7], [1.2, 1.1], [-1, 1.1]], '#0002') + bloco([-1, -0.8, 1, 0.8], 52, 46, p, t) + chamineEm(-0.5, 0, 74) + portaE(0.8, -0.2, d) + janelaE(0.8, -0.8, 18) + janelaE(0.8, 0.45, 18) + janelaD(1, -0.2, 18);
  if (nivel === 2) s += face([[-1.5, -1.2], [1.7, -1.2], [1.7, 1.6], [-1.5, 1.6]], '#0002') + bloco([-1.4, -1.2, 1.4, 0.7], 56, 54, p, t) + chamineEm(-0.8, -0.25, 88) + janelaE(0.7, -1.1, 20) + janelaE(0.7, 0.75, 20) + janelaD(1.4, -0.45, 20)
    + face([[-0.5, 0.7, 0], [0.6, 0.7, 0], [0.6, 1.4, 0], [-0.5, 1.4, 0]], '#c98a4a') + portaE(0.7, -0.18, d) + poste(-0.45, 1.35, 46) + poste(0.55, 1.35, 46) + face([[-0.6, 0.7, 60], [0.7, 0.7, 60], [0.7, 1.5, 44], [-0.6, 1.5, 44]], tom(t, 1.1));
  if (nivel >= 3) {
    s += face([[-1.7, -1.5], [1.8, -1.5], [1.8, 1.8], [-1.7, 1.8]], '#0002');
    if (nivel === 5) s += torre(-1.15, -1.15, p, t, d);
    s += bloco([-1.6, -1.4, 1.2, 0.6], 104, 56, p, t) + chamineEm(-0.7, -0.4, 138);
    for (const u of [-1.35, -0.4, 0.55]) s += janelaE(0.6, u, 66);
    s += janelaE(0.6, -1.35, 16) + janelaD(1.2, -1.1, 66) + janelaD(1.2, -0.2, 66) + janelaD(1.2, -1.1, 16) ;
    if (nivel === 3) s += portaE(0.6, -0.42, d);
    if (nivel >= 4) s += bloco([0.35, -0.5, 1.75, 1.45], 54, 40, p, t) + janelaE(1.45, 0.46, 16, 0.3) + portaE(1.45, 0.86, d, 0.4, 42) + janelaE(1.45, 1.36, 16, 0.3) + janelaD(1.75, 0.2, 16, 0.6); else s += janelaE(0.6, 0.55, 16);
    if (nivel >= 4) s += [[-1.6, 1.3], [-1.05, 1.45], [-0.5, 1.7]].map(([u, v]) => { const [x, y] = ponto(u, v); return `<g transform="translate(${x} ${y})"><ellipse cy="-9" rx="18" ry="13" fill="#2f8a3a"/><circle cx="-7" cy="-13" r="4" fill="#ff8fb8"/><circle cx="6" cy="-10" r="4" fill="#fff"/><circle cx="0" cy="-18" r="4" fill="#ffc93c"/></g>`; }).join('');
  }
  return s;
}
const poste = (u, v, h) => { const [x, y] = ponto(u, v); return `<path d="M${x} ${y}v${-h}" stroke="#fff" stroke-width="6"/>`; };
const chamineEm = (u, v, z) => { const [x, y] = ponto(u, v, z); return `<path d="M${x - 9} ${y}v-34l9-4 9 4v34l-9 5z" fill="#b5653f"/><path d="M${x} ${y + 5}v-34l9-5v34z" fill="#8a4527"/>`; };
function torre(u, v, p, t, d) {
  const l = 0.5, topo = ponto(u, v, 236), a = [[u - l - 0.12, v + l + 0.12, 176], [u + l + 0.12, v + l + 0.12, 176], [u + l + 0.12, v - l - 0.12, 176]].map((x) => ponto(...x));
  const f = (x, y, cor) => `<path d="M${x.join(' ')}L${y.join(' ')}L${topo.join(' ')}z" fill="${cor}"/>`;
  return bloco([u - l, v - l, u + l, v + l], 180, 0, p, t) + janelaE(v + l, u - 0.2, 138, 0.4, 26) + janelaD(u + l, v - 0.2, 138, 0.4, 26) + f(a[0], a[1], t) + f(a[1], a[2], tom(t, 0.72)) + `<path d="M${topo[0]} ${topo[1] + 3}v-34" stroke="#555" stroke-width="3"/><path d="M${topo[0]} ${topo[1] - 31}l26 8-26 9z" fill="${d}"/>`;
}

// ---------------------------------------------------------------- árvores, bichos e enfeites
const copa = (a, b, c, tronco = '#6b4226') => `${sombra(38, 12)}<path d="M-8 0q7-28 0-62h16q-4 32 6 62z" fill="${tronco}"/><g fill="${a}"><circle cx="-22" cy="-70" r="24"/><circle cx="22" cy="-71" r="25"/><circle cy="-94" r="28"/></g><path d="M-46-68a24 23 0 0 0 46 9q20 20 47-9-20 12-44 3-24 12-49-3z" fill="${b}"/><g fill="${c}"><circle cx="-11" cy="-103" r="8"/><circle cx="-28" cy="-79" r="6"/><circle cx="13" cy="-85" r="7"/></g>`;
const frutas = (cor) => `<g fill="${cor}">${[[-30, -64], [-8, -78], [16, -62], [32, -76], [4, -102], [-20, -92], [22, -96]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5.5"/>`).join('')}</g>`;
const verde = ['#3b8f3a', '#2a6d2e', '#7cc257'];
const losango = (t, cor, mais = '') => { const h = t / 2; return face([[-h, -h], [h, -h], [h, h], [-h, h]], cor, mais); };
const ARV = [1, 7, 30, 90, 180, 365];

const COISA = {
  galinha: () => `${sombra(17, 5)}<g transform="translate(0 -17)"><path d="M-20-8q2 22 20 22t18-20l3-16q-8-6-12 3-6 10-14 8-10-4-15 3z" fill="#fff"/><path d="M-20-8q2 22 20 22 12 0 16-9-20 6-36-13z" fill="#dfe6ea"/><path d="M-5 13v5M5 13v5" stroke="#ff9d2e" stroke-width="3"/><path d="M12-22q0-9 5-6 5-5 6 5z" fill="#e23d2e"/><path d="M21-18l10 4-10 3z" fill="#ffae1a"/><circle cx="17" cy="-16" r="2" fill="#222"/></g>`,
  vaca: () => `${sombra(34, 9)}<g stroke="#e9e2da" stroke-width="8" stroke-linecap="round"><path d="M-20-20v18M-8-16v18M12-16v18M22-20v18"/></g><path d="M-32-46q30-9 58 0 8 14 0 28-28 10-56 0-8-14-2-28z" fill="#fff"/><path d="M-26-47q14-4 18 5-2 12-16 10-8-6-2-15zM4-20q-4-14 8-16 12 2 10 14-8 6-18 2z" fill="#4a332a"/><path d="M-33-44q-9 8-6 24" stroke="#4a332a" stroke-width="3" fill="none"/><path d="M22-60q16-6 24 4l2 16q-6 10-16 8-12-6-10-28z" fill="#fff"/><path d="M32-34q10-6 16-2-2 9-9 9-6-1-7-7z" fill="#f3a9a9"/><path d="M22-60l-10-2 8 9zM45-57l9-5-5 10z" fill="#4a332a"/><circle cx="33" cy="-49" r="2.3" fill="#222"/><circle cx="43" cy="-49" r="2.3" fill="#222"/><path d="M-4-14q8 6 12 0" stroke="#f3a9a9" stroke-width="6"/>`,
  laranjeira: () => copa(...verde) + frutas('#ff9420'),
  mangueira: () => `<g transform="scale(1.12)">${copa('#2f7d3a', '#205c2a', '#62ab4f')}${frutas('#f7b52b')}</g>`,
  arvore: () => copa(...verde),
  ipe: () => copa('#ffc21a', '#e59d00', '#ffe27a'),
  ipebranco: () => copa('#fff', '#e3d5dc', '#ffe3ef'),
  flores: () => [[-22, 2, '#ff6f91'], [0, -9, '#ffc93c'], [22, 1, '#fff'], [0, 12, '#b06fe0'], [-12, -5, '#fff'], [13, 9, '#ff6f91']].map(([x, y, c]) => `<path d="M${x} ${y}v-13" stroke="#2f8a3a" stroke-width="3"/><circle cx="${x}" cy="${y - 16}" r="7" fill="${c}"/><circle cx="${x}" cy="${y - 16}" r="2.6" fill="#a8641a"/>`).join(''),
  cerca: () => `<path d="M-48-14L0 10 48-14M-48-26L0-2 48-26" stroke="#e8d3ae" stroke-width="6" fill="none"/><path d="M-46-6v-28M-23 5v-28M0 17v-28M23 5v-28M46-6v-28" stroke="#fff4dc" stroke-width="8" stroke-linecap="round"/>`,
  caminho: () => losango(1, '#dcc290') + '<g fill="#c7a970"><ellipse cx="-16" cy="2" rx="9" ry="4"/><ellipse cx="14" cy="-7" rx="8" ry="3.6"/><ellipse cx="10" cy="11" rx="8" ry="3.6"/></g>',
  banco: () => `${sombra(30, 8)}<path d="M-24-8v12M20 6v10M-14-12v8" stroke="#5a3a1c" stroke-width="5"/><path d="M-30-14l12-7 46 22-12 7z" fill="#c98a4a"/><path d="M-18-21l46 22v-16l-46-22z" fill="#a86c33"/><path d="M-18-29l46 22" stroke="#7a4a1f" stroke-width="2.5"/>`,
  espantalho: () => `${sombra(16, 5)}<path d="M0 2v-62" stroke="#7a4a1f" stroke-width="6"/><path d="M-32-44h64" stroke="#7a4a1f" stroke-width="5"/><path d="M-26-52h52l4 14-16-1 3 24h-34l3-24-16 1z" fill="#3f6fb8"/><path d="M-6-52h12v37H-6z" fill="#e23d2e"/><path d="M-36-40l8-8v11zM36-40l-8-8v11z" fill="#f3cf6b"/><circle cy="-64" r="12" fill="#f3dba6"/><path d="M-22-70h44l-10-5-4-16h-16l-4 16z" fill="#d9a441"/><circle cx="-4" cy="-65" r="1.9" fill="#222"/><circle cx="5" cy="-65" r="1.9" fill="#222"/><path d="M-5-59q5 4 10 0" stroke="#222" stroke-width="1.8" fill="none"/>`,
  poco: () => `${sombra(36, 13)}<path d="M-26-6v-16h52v16a26 12 0 0 1-52 0z" fill="#a9a294"/><path d="M-26-16h52M-10 5v-10M10 5v-10" stroke="#847d70" stroke-width="2.5"/><ellipse cy="-22" rx="26" ry="11" fill="#c2bbad"/><ellipse cy="-22" rx="18" ry="7" fill="#2c6e8f"/><path d="M-22-22v-40M22-22v-40" stroke="#7a4a1f" stroke-width="5"/><path d="M-34-58L0-82 34-58z" fill="#c8452e"/><path d="M0-58v22" stroke="#555" stroke-width="2"/><path d="M-6-38h12l-2 11h-8z" fill="#8a5a2c"/>`,
  trator: () => `<g transform="translate(-186 -412)"><ellipse cx="186" cy="424" rx="66" ry="12" fill="#0003"/><path d="M142 372h40v-34h44l8 34v34h-92z" fill="#e23d2e"/><path d="M142 390h92v16h-92z" fill="#a82318"/><path d="M190 346h30l5 24h-35z" fill="#cdeff7"/><path d="M156 372v-26h7v26z" fill="#444"/><g fill="#2b2b2b"><circle cx="214" cy="402" r="25"/><circle cx="154" cy="410" r="16"/></g><circle cx="214" cy="402" r="11" fill="#ffc93c"/><circle cx="154" cy="410" r="7" fill="#ffc93c"/></g>`,
  carroca: () => `<g transform="translate(-84 -612)"><ellipse cx="88" cy="622" rx="62" ry="10" fill="#0003"/><path d="M30 572h100l-10 32H40z" fill="#a0632f"/><path d="M34 584h92" stroke="#74431b" stroke-width="4"/><path d="M130 588l34 12" stroke="#74431b" stroke-width="6" stroke-linecap="round"/><g fill="#d9b77a"><ellipse cx="54" cy="566" rx="17" ry="14"/><ellipse cx="82" cy="562" rx="18" ry="16"/><ellipse cx="108" cy="567" rx="16" ry="13"/></g><g fill="none" stroke="#4b2a10" stroke-width="5"><circle cx="58" cy="606" r="15"/><circle cx="106" cy="606" r="15"/></g></g>`,
  fogueira: () => `${sombra(34, 9)}<path d="M-26 4L26-10M-26-10L26 4" stroke="#6b4226" stroke-width="10" stroke-linecap="round"/><path d="M0-62q26 26 16 48-6 12-18 12t-18-14q-4-18 12-26 8-6 8-20z" fill="#ff8c1a"/><path d="M0-34q12 12 6 24-10 8-14-4 0-10 8-20z" fill="#ffe27a"/>`,
  catavento: () => `${sombra(24, 8)}<path d="M-13 0L-3-84h6L13 0M-9-28L9-14M9-28L-9-14M-6-54L7-40M6-54L-7-40" stroke="#6d7684" stroke-width="3.4" fill="none"/><g transform="translate(0 -88)">${[0, 60, 120, 180, 240, 300].map((a) => `<path transform="rotate(${a})" d="M-4-6L-9-32H9L4-6z" fill="${a % 120 ? '#fff' : '#e23d2e'}"/>`).join('')}<circle r="6" fill="#ffc93c"/></g>`,
  // o pato vem separado: no mapa ele nada (fazenda-mapa.js); no botão da Loja fica parado no lago
  lago: () => AGUA + `<g transform="translate(10 14)">${PATO}</g>` + PLANTAS,
  'lago-agua': () => AGUA + PLANTAS,
  terreiro: () => losango(2.9, '#c9835a') + losango(2.6, '#d99a70') + [-0.8, -0.1, 0.6].map((v) => face([[-0.1, v], [1.2, v], [1.2, v + 0.5], [-0.1, v + 0.5]], '#6b3a1f')).join('') + bloco([-1.35, -1.2, -0.35, 1.1], 46, 34, '#f3e3c0', '#8a4a2c') + janelaD(-0.35, -0.9, 14) + face([[-0.35, -0.1, 0], [-0.35, 0.5, 0], [-0.35, 0.5, 36], [-0.35, -0.1, 36]], '#7a4524'),
};
/** Árvore da mineração: cresce com os dias em que a pessoa minerou. */
function arvoreMina(dias) {
  const n = ARV.filter((d) => dias >= d).length;
  if (!n) return `${sombra(14, 5)}<path d="M0 0v-16" stroke="#5b8f3a" stroke-width="4"/><path d="M0-14q-14-2-14-12 12 0 14 12zM0-16q12-2 13-12-12 0-13 12z" fill="#7cc257"/>`;
  return `<g transform="scale(${0.55 + n * 0.17})">${copa('#2f7d32', '#22602a', '#58a83f', '#5b3a20')}${n >= 4 ? frutas('#ffd54a') : ''}${n >= 6 ? '<path d="M-6-36H8v13H-6z" fill="#ffc93c"/>' : ''}</g>`;
}
const terra = (molhada) => { const h = 0.47, a = molhada ? '#6b3319' : '#8f4e2b'; return face([[-h, h], [h, h], [h, h, -7], [-h, h, -7]], '#5a2c17') + face([[h, -h], [h, h], [h, h, -7], [h, -h, -7]], '#4a2312') + losango(h * 2, a) + `<path d="${[-0.25, 0, 0.25].map((v) => `M${P(-0.38, v)}L${P(0.38, v)}`).join('')}" stroke="${molhada ? '#4e2410' : '#6f381d'}" stroke-width="4.5" stroke-linecap="round"/>`; };
const MATO = `<g transform="translate(-34 6) scale(.8)">${copa('#2f6f3c', '#1f5029', '#4b9150')}</g><g transform="translate(30 12) scale(.68)">${copa('#3a7f41', '#275c2e', '#5fa85c')}</g>`;
const PLACA = `${sombra(20, 6)}<path d="M0 0v-46" stroke="#6b4226" stroke-width="7"/><path d="M-44-84h88v42h-88z" fill="#e2b877" stroke="#8a5a2c" stroke-width="4"/><path d="M-11-64h22v15h-22z" fill="#6b4226"/><path d="M-7-64v-5q7-10 14 0v5" fill="none" stroke="#6b4226" stroke-width="4"/>`;

const JUNCO = '<g fill="none" stroke-linecap="round"><path d="M-10 4q-4-18-12-26M-4 4q-1-22-4-38M3 4q1-24 5-42M9 4q3-16 12-24" stroke="#3f8f3c" stroke-width="4"/><path d="M-8-34v-11M8-38v-12" stroke="#7a4a1f" stroke-width="7"/></g>';
const PEDRA = '<path d="M-20 5q-4-14 9-18 14-5 22 5 10 2 9 12-18 8-40 1z" fill="#9a968c"/><path d="M-11-13q14-5 22 5-12-2-24 4z" fill="#bcb8ad"/><path d="M14 8q-1-8 7-9 9 1 8 9-8 3-15 0z" fill="#86827a"/>';
const VITORIA = '<ellipse cx="-13" cy="2" rx="13" ry="6" fill="#4fa04a"/><ellipse cx="9" cy="-4" rx="11" ry="5" fill="#5fb257"/><path d="M-13 2l12-3-3 5z" fill="#4fb3dc"/><circle cx="9" cy="-8" r="4.5" fill="#ff8fb8"/>';
// ---------------------------------------------------------------- a vila: oito obras, na ordem em que são feitas
const relogio = (u, v, z, r = 10) => { const [x, y] = ponto(u, v, z); return `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="#6b3a1c" stroke-width="2"/><path d="M${x} ${y - r * 0.6}V${y}l${r * 0.45} ${r * 0.25}" stroke="#333" stroke-width="2" fill="none"/>`; };
const chao = (a, b, c, d, cor) => face([[a, b], [c, b], [c, d], [a, d]], cor);
const piramide = (l, z, h, cor) => { const o = l + 0.12; return face([[-o, o, z], [o, o, z], [0, 0, z + h]], cor) + face([[o, o, z], [o, -o, z], [0, 0, z + h]], tom(cor, 0.72)); };
function ponte() {
  const M = 3.5, L = 0.55, z = (u) => 2 + 32 * (1 - (u / M) ** 2), vao = (u) => Math.max(0, 20 * (1 - (u / 2.5) ** 2)), us = Array.from({ length: 29 }, (_, i) => -M + i / 4), volta = [...us].reverse();
  const grade = (v) => `<path d="M${us.map((u) => P(u, v, z(u) + 20)).join('L')}" fill="none" stroke="#a86c33" stroke-width="5"/>${us.filter((_, i) => i % 4 === 0).map((u) => `<path d="M${P(u, v, z(u))}L${P(u, v, z(u) + 22)}" stroke="#8a5a2c" stroke-width="5"/>`).join('')}`;
  return grade(-L) + face([...us.map((u) => [u, -L, z(u)]), ...volta.map((u) => [u, L, z(u)])], '#d2a067') + us.filter((_, i) => i % 2).map((u) => `<path d="M${P(u, -L, z(u))}L${P(u, L, z(u))}" stroke="#b8864f" stroke-width="2"/>`).join('') + face([...us.map((u) => [u, L, z(u)]), ...volta.map((u) => [u, L, vao(u)])], '#a9a294') + grade(L);
}
export const OBRA = [
  () => chao(-1.8, -0.9, 1.8, 1.25, '#d9cdb4') + bloco([-1.6, -0.7, 1.6, 0.7], 50, 38, '#f3d9a4', '#b8432d') + portaE(0.7, -0.23, '#6b3a1c') + janelaE(0.7, -1.35, 16) + janelaE(0.7, 0.85, 16) + janelaD(1.6, -0.2, 14) + relogio(1.6, 0, 60),
  () => chao(-1.6, -1.2, 1.6, 1.3, '#d9cdb4') + bloco([-1.3, -1, 1.3, 0.8], 80, 46, '#f6e7c8', '#2c6e8f') + [-1.1, 0.68].map((u) => janelaE(0.8, u, 14) + janelaE(0.8, u, 48)).join('') + janelaE(0.8, -0.2, 50) + portaE(0.8, -0.23, '#2c6e8f') + [-0.7, 0.1].map((v) => janelaD(1.3, v, 14) + janelaD(1.3, v, 48)).join('') + (() => { const [x, y] = ponto(0, -0.1, 124); return `<path d="M${x} ${y}v-40" stroke="#555" stroke-width="3"/><path d="M${x} ${y - 38}l28 9-28 9z" fill="#e23d2e"/>`; })(),
  ponte,
  () => chao(-1.4, -1.1, 1.4, 1.5, '#d9cdb4') + bloco([-1.1, -0.9, 1.1, 0.9], 64, 0, '#ffe2d0', '#e9b79a') + janelaE(0.9, -0.95, 12, 1, 28) + portaE(0.9, 0.35, '#7a4524') + janelaD(1.1, -0.45, 16, 0.9) + [0, 1, 2, 3, 4, 5, 6, 7].map((i) => { const u = -1.14 + i * 0.285; return face([[u, 0.9, 58], [u + 0.285, 0.9, 58], [u + 0.285, 1.35, 44], [u, 1.35, 44]], i % 2 ? '#fff' : '#e2703a'); }).join(''),
  () => `${sombra(44, 15)}<path d="M-32 0L-21-96H21L32 0a32 12 0 0 1-64 0z" fill="#f3ead6"/><path d="M8 12L10-96H21L32 0Q26 9 8 12z" fill="#d8ccb2"/><path d="M-27-94Q0-140 27-94 0-84-27-94z" fill="#98301f"/><path d="M-10 11v-26q10-10 20 0v26z" fill="#6b3a1c"/><circle cy="-52" r="7" fill="#8fd3e8" stroke="#fff" stroke-width="3"/><g transform="translate(0 -92)">${[20, 110, 200, 290].map((a) => `<g transform="rotate(${a})"><path d="M0 0v-66" stroke="#7a5a3a" stroke-width="4"/><path d="M0-14h17v-50H0z" fill="#fff" stroke="#7a5a3a" stroke-width="2"/></g>`).join('')}<circle r="6" fill="#6b3a1c"/></g>`,
  () => chao(-1.8, -1.2, 1.8, 1.5, '#d9cdb4') + bloco([-1.5, -1, 1.5, 0.9], 72, 42, '#e8dcc6', '#a08c69') + portaE(0.9, -0.23, '#6b3a1c') + [-1.4, -0.95, -0.5, 0.35, 0.8, 1.22].map((u) => face([[u, 0.9, 0], [u + 0.18, 0.9, 0], [u + 0.18, 0.9, 64], [u, 0.9, 64]], '#fff')).join('') + [-0.75, 0.15].map((v) => janelaD(1.5, v, 20, 0.45, 34)).join(''),
  () => `${sombra(60, 24)}<path d="M-54-12v10a54 22 0 0 0 108 0v-10z" fill="#b3a58c"/><ellipse cy="-12" rx="54" ry="22" fill="#d9cdb4"/><path d="M-46-14v-52M-20-28v-52M20-28v-52M46-14v-52M-18 4v-60M18 4v-60" stroke="#fff" stroke-width="6"/><path d="M-46-28Q0 6 46-28" stroke="#fff" stroke-width="3" fill="none"/><path d="M-62-62Q0-34 62-62L0-116z" fill="#2f7d62"/><path d="M10-49Q42-52 62-62L0-116z" fill="#236350"/><circle cy="-118" r="6" fill="#ffc93c"/>`,
  () => chao(-0.9, -0.9, 0.9, 0.9, '#d9cdb4') + bloco([-0.55, -0.55, 0.55, 0.55], 156, 0, '#d98a5b', '#6b3a1c') + piramide(0.55, 156, 52, '#7a4524') + relogio(0, 0.55, 126, 13) + relogio(0.55, 0, 126, 13) + portaE(0.55, -0.22, '#6b3a1c') + janelaE(0.55, -0.16, 72, 0.32, 24) + janelaD(0.55, -0.16, 72, 0.32, 24),
];
/** Quanto cada obra tem de altura, para ela subir aos poucos. */
export const ALTURA_OBRA = [100, 175, 120, 75, 165, 130, 125, 215];
const pau = (a, b) => `M${P(...a)}L${P(...b)}`;
function andaime(i) {
  const [U, V, H] = i === 2 ? [3.3, 0.9, 74] : [1.75, 1.45, Math.min(150, ALTURA_OBRA[i])], us = [-U, -U / 3, U / 3, U];
  const alturas = Array.from({ length: Math.floor(H / 36) }, (_, k) => (k + 1) * 36);
  return `<path d="${us.map((u) => pau([u, V, 0], [u, V, H])).join('')}${(i === 2 ? [] : [-V, 0]).map((v) => pau([U, v, 0], [U, v, H])).join('')}${alturas.map((z) => pau([-U, V, z], [U, V, z]) + (i === 2 ? '' : pau([U, V, z], [U, -V, z]))).join('')}" stroke="#c98a3a" stroke-width="5" stroke-linecap="round" fill="none"/>`;
}
const estaca = (u, v) => { const [x, y] = ponto(u, v); return `<path d="M${x} ${y}v-20" stroke="#8a5a2c" stroke-width="5"/><path d="M${x} ${y - 20}l14 5-14 5z" fill="#e2703a"/>`; };
const fundacao = (i) => (i === 2 ? [-3.3, 3.3].map((u) => face([[u - 0.3, 0.55, 0], [u + 0.3, 0.55, 0], [u + 0.3, 0.55, 10], [u - 0.3, 0.55, 10]], '#a9a294') + face([[u - 0.3, -0.55, 10], [u + 0.3, -0.55, 10], [u + 0.3, 0.55, 10], [u - 0.3, 0.55, 10]], '#c2bbad')).join('') : chao(-1.4, -1, 1.4, 1, '#b58a5a') + chao(-1.2, -0.8, 1.2, 0.8, '#c79d6b') + estaca(-1.4, -1) + estaca(1.4, -1) + estaca(-1.4, 1) + estaca(1.4, 1));
/** Desenho por chave: 'casa:1:0:0:0', 'pe:<café>:<fase>', 'terra:0|1', 'mina:<dias>', 'mato', 'placa' ou o nome da coisa. */
export function desenho(chave) {
  const [k, a, b, c, d] = chave.split(':');
  if (k === 'casa') return { corpo: casa({ nivel: +a, parede: +b, telhado: +c, porta: +d }), caixa: +a === 5 ? [-220, -350, 440, 460] : [-220, -260, 440, 370] };
  if (k === 'pe') return { corpo: `<g transform="scale(.86)">${planta(a, +b)}</g>`, caixa: [-46, -66, 92, 86] };
  if (k === 'terra') return { corpo: terra(a === '1'), caixa: [-52, -28, 104, 64] };
  if (k === 'mina') return { corpo: arvoreMina(+a), caixa: [-86, -210, 172, 240] };
  if (k === 'mato') return { corpo: MATO, caixa: [-80, -100, 160, 125] };
  if (k === 'placa') return { corpo: PLACA, caixa: [-50, -92, 100, 104] };
  if (k === 'obra' || k === 'andaime' || k === 'fundacao') return { corpo: k === 'obra' ? OBRA[a]() : k === 'andaime' ? andaime(+a) : fundacao(+a), caixa: a === '2' ? [-220, -130, 440, 260] : [-165, -225, 330, 310] };
  if (k === 'junco') return { corpo: JUNCO, caixa: [-28, -56, 56, 64] };
  if (k === 'pedra') return { corpo: PEDRA, caixa: [-26, -20, 58, 32] };
  if (k === 'vitoria') return { corpo: VITORIA, caixa: [-28, -16, 56, 28] };
  if (k === 'pato') return { corpo: PATO, caixa: [-46, -56, 92, 66] };
  const t = COISAS[k === 'lago-agua' ? 'lago' : k].t;
  return { corpo: COISA[k](), caixa: t === 1 ? [-60, -145, 120, 175] : t === 2 ? [-90, -90, 180, 120] : [-155, -125, 310, 215] };
}
// Recorte justo para as listas: no mapa a caixa tem folga, aqui o desenho ocupa o ícone.
const JUSTO = { galinha: [-28, -44, 60, 52], vaca: [-44, -72, 104, 82], caminho: [-52, -28, 104, 56], cerca: [-54, -44, 108, 66], flores: [-34, -36, 68, 52], banco: [-36, -36, 72, 48], espantalho: [-42, -94, 84, 102], poco: [-42, -88, 84, 104], fogueira: [-40, -68, 80, 84], catavento: [-40, -126, 80, 136], trator: [-72, -80, 144, 102], carroca: [-60, -72, 150, 92] };
const JUSTO_OBRA = [[-130, -110, 260, 190], [-120, -180, 240, 260], [-210, -125, 420, 235], [-115, -95, 230, 175], [-80, -170, 160, 190], [-140, -140, 280, 230], [-70, -130, 140, 160], [-60, -215, 120, 265]];
const ARVORE = [-52, -128, 104, 144];
export function iconeDe(chave) { const { corpo, caixa } = desenho(chave), c = JUSTO[chave] || (chave.startsWith('obra:') && JUSTO_OBRA[chave.slice(5)]) || (/^(ipe|ipebranco|arvore|laranjeira|mangueira)$/.test(chave) ? ARVORE : caixa); return `<svg class="fz-ico" viewBox="${c.join(' ')}" aria-hidden="true">${corpo}</svg>`; }
export const svgDe = (chave, classe = 'fz-ico') => { const { corpo, caixa } = desenho(chave); return `<svg class="${classe}" xmlns="http://www.w3.org/2000/svg" viewBox="${caixa.join(' ')}" width="${caixa[2]}" height="${caixa[3]}" aria-hidden="true">${corpo}</svg>`; };
