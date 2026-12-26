// Fazenda do Grão: mostra a fazenda e pede cada ação ao servidor (que decide tudo).
// Entre uma resposta e outra, a página só faz a conta do crescimento para desenhar.
import { $, el, t, inteiro, curto } from './util.js';
import { chamar, temSessao, mostrarEntrar, sair } from './entrada.js';
import { queimar, motivo, andamento, esquecer, avisoAndamento } from './queima.js';
import { icone, obraAtual } from './fazenda-desenho.js';
import { iconeDe } from './fazenda-sprites.js';
import { criarMapa, TINTAS } from './fazenda-mapa.js';
import * as R from '../../comum/fazenda.js';

const COISA = {
  galinha: ['Galinha', 'Chicken'], laranjeira: ['Laranjeira', 'Orange tree'], mangueira: ['Mangueira', 'Mango tree'], vaca: ['Vaca', 'Cow'], terreiro: ['Terreiro de secar café', 'Coffee drying yard'],
  caminho: ['Caminho', 'Path'], cerca: ['Cerca', 'Fence'], flores: ['Flores', 'Flowers'], arvore: ['Árvore', 'Tree'], banco: ['Banco', 'Bench'], espantalho: ['Espantalho', 'Scarecrow'], poco: ['Poço', 'Well'],
  ipe: ['Ipê-amarelo', 'Yellow ipê tree'], lago: ['Laguinho com pato', 'Pond with a duck'], trator: ['Trator', 'Tractor'], ipebranco: ['Ipê-branco', 'White ipê tree'], carroca: ['Carroça de sacas', 'Cart of coffee bags'], fogueira: ['Fogueira', 'Bonfire'], catavento: ['Cata-vento', 'Windmill'], arvoremina: ['Árvore da mineração', 'Mining tree'],
};
const ZONA = { morro: ['Morro', 'Hill'], rio: ['Beira do rio', 'Riverside'], pomar: ['Pomar', 'Orchard'] };
const ZONA_TXT = { morro: ['cafés raros e lendários rendem 30% a mais', 'rare and legendary coffees yield 30% more'], rio: ['a rega dura 6 horas em vez de 3', 'watering lasts 6 hours instead of 3'], pomar: ['bichos e frutas rendem o dobro', 'animals and fruit yield double'] };
const ESTACAO = { florada: ['Florada', 'Bloom'], colheita: ['Colheita', 'Harvest'], seca: ['Seca', 'Dry season'], chuva: ['Chuvas', 'Rains'] };
const OBRAS = [['a estação de trem', 'the train station'], ['a escola', 'the school'], ['a ponte', 'the bridge'], ['a padaria', 'the bakery'], ['o moinho', 'the windmill'], ['a biblioteca', 'the library'], ['o coreto', 'the bandstand'], ['a torre do relógio', 'the clock tower']];
const CLASSE = [['comum', 'common'], ['incomum', 'uncommon'], ['raro', 'rare'], ['lendário', 'legendary']];

let G = null, M = null, V = null; // geral, minha fazenda, fazenda visitada
let cafes = new Map(), recebida = 0, aba = 'sementes', modo = 'cuidar', pondo = null, movendo = null, tinta = null, mao = R.ARABICA, cruz = [null, null], achado = null, ocupado = false, catTodos = false;

const html = (tag, props, codigo) => { const e = el(tag, props); e.innerHTML = codigo; return e; }; // só com os nossos desenhos
const nomeCafe = (id) => { const c = cafes.get(id); return c ? c.nome || t(`Café nº ${c.numero}`, `Coffee no. ${c.numero}`) : t('Café novo', 'New coffee'); };
const quem = (x) => x.nome || curto(x.conta);
const tempo = (s) => { const h = Math.floor(s / 3600), m = Math.ceil((s % 3600) / 60); return h >= 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : h ? (m ? `${h} h ${m} min` : `${h} h`) : `${Math.max(1, m)} min`; };
function dizer(txt, ruim = false) { const r = $('fz-recado'); r.textContent = txt; r.className = 'g-status' + (ruim ? ' ruim' : ''); }

const nomeCoisa = (id) => t(...COISA[id]);
const sacasTxt = (n) => t(`${inteiro(n)} ${n === 1 ? 'saca' : 'sacas'}`, `${inteiro(n)} ${n === 1 ? 'bag' : 'bags'}`);

// Fazenda de mostra, para quem ainda não entrou.
const EXEMPLO = (() => {
  const cafe = [R.ARABICA, '10.2.1.0', '7.3.1.0', R.BOURBON, '5.2.0.0', '9.3.4.3'], lotes = [];
  for (let y = 5; y < 9; y++) for (let x = 5; x < 9; x++) { const i = lotes.length; lotes.push({ x, y, c: cafe[i % 6], total: 100, falta: [0, 0, 25, 0, 55][i % 5], agua: 0 }); }
  const c = (id, x, y) => ({ id, x, y, falta: 9e9 });
  return { conta: 'exemplo', T: 12, zonas: ['pomar'], casa: { x: 1, y: 1, nivel: 3, parede: 0, telhado: 0, porta: 0 }, lotes, dias: 40,
    coisas: [c('arvoremina', 7, 1), c('ipe', 10, 1), c('poco', 9, 3), c('lago', 1, 8), c('espantalho', 10, 6), c('galinha', 5, 3), c('galinha', 6, 3), c('vaca', -3, -4), c('laranjeira', -5, -2), c('laranjeira', -2, -6), c('mangueira', -6, -6), c('flores', 0, 5), c('flores', 5, 0), c('trator', 9, 9), ...[0, 1, 2, 3].map((i) => c('caminho', 3, 5 + i)).slice(0, 3), c('caminho', 4, 7)] };
})();

const maiuscula = (x) => x[0].toUpperCase() + x.slice(1);
const parteDaVila = () => Math.min(1, G.vila.colhidas / G.vila.meta);
function vilaNoMapa() { const v = G.vila; return { obras: v.obras, batida: v.batida, parte: parteDaVila(), letreiro: [t('Vila: ', 'Village: ') + t(...OBRAS[obraAtual(v.obras, v.batida)]), t(`${inteiro(v.colhidas)} de ${inteiro(v.meta)} sacas`, `${inteiro(v.colhidas)} of ${inteiro(v.meta)} bags`)] }; }
function contarObra(i) {
  const v = G.vila, nome = maiuscula(t(...OBRAS[i]));
  if (!v.batida && i === v.obras % 8) return t(`${nome}: a obra desta semana. As sacas de todos somam: ${inteiro(v.colhidas)} de ${inteiro(v.meta)}.`, `${nome}: this week's building. Everyone's bags add up: ${inteiro(v.colhidas)} of ${inteiro(v.meta)}.`);
  if (v.obras >= 8 || i < v.obras) return t(`${nome}: já construída pela vila.`, `${nome}: already built by the village.`).replace(/^(O .*)construída/, '$1construído');
  return t(`${nome}: ainda vai ser feita. É uma obra por semana, se a vila bater a meta.`, `${nome}: still to come. One building a week, if the village reaches its goal.`).replace(/^(O .*)feita/, '$1feito');
}
const PLACAS = Object.fromEntries(Object.entries(R.ZONAS).map(([id, z]) => [id, [t(...ZONA[id]), t(`abre com ${sacasTxt(z.sacas)}`, `opens for ${sacasTxt(z.sacas)}`) + (z.descobertas ? t(` e ${z.descobertas} descobertas`, ` and ${z.descobertas} discoveries`) : '')]]));
const mapa = criarMapa($('fz-cena'), { aoTocar: tocar, aoMirar: mirar });
const minhaVez = () => Boolean(M) && !V;
function desenharCena() {
  const f = V || M || EXEMPLO;
  mapa.mostrar(minhaVez() && tinta ? { ...f, casa: { ...f.casa, ...tinta } } : f, { conta: f.conta, estacao: G?.estacao.id, dias: f.dias, base: f === EXEMPLO ? performance.now() : recebida, placas: V ? null : PLACAS, vila: G && vilaNoMapa() });
}
/** O que dá para fazer de uma vez agora. */
function contas() {
  const l = M.lotes.map((x) => mapa.lote(x));
  return { colher: l.filter((x) => x.c && x.parte >= 1).length + M.coisas.filter((c) => mapa.rendeu(c)).length, regar: l.filter((x) => x.c && x.parte < 1 && !x.molhada).length, plantar: Math.min(l.filter((x) => !x.c).length, mao === R.ARABICA ? Infinity : M.sementes[mao] || 0) };
}
function desenharTudo() {
  $('fz-tudo').classList.toggle('oculto', !minhaVez());
  if (!minhaVez()) return;
  const n = contas();
  for (const [id, txt] of [['colher', t('Colher tudo', 'Harvest all')], ['regar', t('Regar tudo', 'Water all')], ['plantar', t('Plantar tudo', 'Plant all')]]) { const b = $('fz-tudo-' + id); b.textContent = n[id] ? `${txt} (${n[id]})` : txt; b.disabled = !n[id]; }
}

// ------------------------------------------------------------------ ações
async function agir(acao, corpo, feito) {
  if (ocupado) return null;
  ocupado = true;
  try {
    const r = await chamar('/api/fazenda/' + acao, corpo);
    M = r.fazenda; recebida = performance.now(); if (G) G.vila = r.vila;
    if (r.novo || acao === 'nomear' || acao === 'comprar') await lerCafes();
    dizer(feito ? feito(r) : '');
    desenhar();
    return r;
  } catch (e) { dizer(e.message, true); if (e.status === 401) { M = null; desenhar(); } return null; } finally { ocupado = false; }
}
// ---- pôr, arar e mudar de lugar
/** Troca o que o toque no mapa faz. */
function usar(m, { item = null, recado = '' } = {}) {
  modo = m; pondo = item; movendo = null; mapa.fantasma(null); mapa.soChao(m === 'arar' || m === 'colocar');
  dizer(recado); desenhar();
}
const AJUDA_MODO = {
  cuidar: () => '', adubo: () => t('Toque numa planta que está crescendo.', 'Tap a growing plant.'),
  arar: () => t(`Toque num gramado livre para fazer um lote. Custa ${sacasTxt(R.custoLote(M.lotes.length))}.`, `Tap free grass to make a plot. It costs ${sacasTxt(R.custoLote(M.lotes.length))}.`),
  mover: () => t('Toque no que quer mudar de lugar.', 'Tap what you want to move.'), guardar: () => t('Toque num enfeite para guardar. Ele fica na Loja, para pôr de novo de graça.', 'Tap a decoration to store it. It stays in the Shop, to place again for free.'),
};
const tamanho = () => (modo === 'arar' ? 1 : modo === 'colocar' ? R.COISAS[pondo].t : movendo ? movendo.t : 0);
/** Onde cairia o que está na mão, se a pessoa tocar em (x, y). */
function previsto(a) {
  const n = tamanho(); if (!n) return null;
  const x = a.x - Math.floor((n - 1) / 2), y = a.y - Math.floor((n - 1) / 2);
  return { x, y, t: n, ok: R.cabe(M, x, y, n, movendo ? R.objetoEm(M, movendo.x, movendo.y)?.o : null) };
}
function mirar(a, teclado) {
  $('fz-cena').classList.toggle('mao', Boolean(a.objeto && minhaVez()) || a.obra !== undefined);
  if (!minhaVez()) return;
  mapa.fantasma(previsto(a));
  if (teclado) dizer(descrever(a));
}
function descrever({ x, y, objeto: b }) {
  const onde = t(`Coluna ${x + 1}, linha ${y + 1}: `, `Column ${x + 1}, row ${y + 1}: `);
  if (!b) return onde + (R.objetoEm(M, x, y) ? t('ocupado', 'taken') : t('livre', 'free'));
  if (b.tipo === 'casa') return onde + t('casa', 'house');
  if (b.tipo === 'coisa') return onde + nomeCoisa(b.o.id);
  const l = mapa.lote(b.o);
  return onde + (!l.c ? t('lote vazio', 'empty plot') : `${nomeCafe(l.c)}, ` + (l.parte >= 1 ? t('pronto para colher', 'ready to harvest') : l.molhada ? t('crescendo, molhado', 'growing, wet') : t('crescendo, seco', 'growing, dry')));
}
async function construir(a) {
  const p = previsto(a), naoCabe = () => dizer(t('Não cabe aí: precisa de gramado livre dentro da sua terra.', 'It does not fit there: you need free grass inside your land.'), true);
  if (!p.ok) return naoCabe();
  if (modo === 'mover') {
    const r = await agir('mover', { x: movendo.x, y: movendo.y, px: p.x, py: p.y }, () => t('Pronto, mudou de lugar.', 'Done, moved.'));
    if (r) { movendo = null; mapa.soChao(false); mapa.fantasma(null); }
  } else if (modo === 'arar') {
    await agir('arar', { x: p.x, y: p.y }, (r) => t(`Lote pronto. O próximo custa ${sacasTxt(R.custoLote(r.fazenda.lotes.length))}.`, `Plot ready. The next one costs ${sacasTxt(R.custoLote(r.fazenda.lotes.length))}.`));
    mapa.fantasma(null);
  } else {
    const id = pondo, r = await agir('colocar', { item: id, x: p.x, y: p.y }, () => t(`${nomeCoisa(id)}: agora está na sua fazenda.`, `${nomeCoisa(id)}: now on your farm.`));
    mapa.fantasma(null);
    if (r && !podePor(id)) { const txt = $('fz-recado').textContent; usar('cuidar', { recado: txt }); }
  }
}
/** Dá para pôr mais um igual? Os de GRAO, só um por vez, para ninguém gastar sem querer. */
function podePor(id) { const k = R.COISAS[id]; return Boolean(M.guardados[id]) || (!k.unico && k.moeda !== 'grao' && M.sacas >= R.precoDe(id, quantos(id))); }
const quantos = (id) => M.coisas.filter((c) => c.id === id).length;

function tocar(a) {
  if (a.obra !== undefined && G && !tamanho()) return dizer(contarObra(a.obra));
  if (!minhaVez()) return;
  const b = a.objeto;
  if (tamanho()) return construir(a);
  if (modo === 'mover') {
    if (!b) return dizer(AJUDA_MODO.mover());
    if (b.o.c) return dizer(t('Colha antes de mudar este lote de lugar.', 'Harvest before moving this plot.'), true);
    movendo = { x: b.x, y: b.y, t: b.t }; mapa.soChao(true); mapa.fantasma({ ...movendo, ok: true });
    return dizer(t('Agora toque no lugar novo.', 'Now tap the new spot.'));
  }
  if (modo === 'guardar') return b ? agir('guardar', { x: b.x, y: b.y }, (r) => t(`${nomeCoisa(r.item)}: guardado na Loja.`, `${nomeCoisa(r.item)}: stored in the Shop.`)) : dizer(AJUDA_MODO.guardar());
  if (!b) {
    const z = R.zonaDe(a.x, a.y, M.T);
    if (z && z !== 'sede' && !M.zonas.includes(z)) { aba = 'construir'; desenhar(); return dizer(t(`${t(...ZONA[z])}, ainda mata fechada. Aberta, ${t(...ZONA_TXT[z])}. Abra na aba Construir.`, `${t(...ZONA[z])}, still thick woods. Once open, ${t(...ZONA_TXT[z])}. Open it in the Build tab.`)); }
    return dizer('');
  }
  if (b.tipo === 'casa' || b.o.id === 'terreiro') { aba = 'construir'; desenhar(); return dizer(b.tipo === 'casa' ? t('Amplie ou pinte a casa na aba Construir.', 'Expand or paint the house in the Build tab.') : t('Ponha sacas para secar na aba Construir.', 'Put bags to dry in the Build tab.')); }
  if (b.tipo === 'coisa') {
    if (!R.COISAS[b.o.id].rende) return dizer(b.o.id === 'arvoremina' ? t(`Esta árvore cresce com a sua mineração: ${inteiro(M.dias)} dias até agora.`, `This tree grows with your mining: ${inteiro(M.dias)} days so far.`) : nomeCoisa(b.o.id) + '.');
    if (!mapa.rendeu(b.o)) return dizer(t(`${nomeCoisa(b.o.id)}: rende de novo em ${tempo(b.o.falta - mapa.passou())}.`, `${nomeCoisa(b.o.id)}: ready again in ${tempo(b.o.falta - mapa.passou())}.`));
    return colher({ x: b.x, y: b.y });
  }
  const l = mapa.lote(b.o), onde = { x: b.x, y: b.y };
  if (!l.c) return modo === 'adubo' ? dizer(AJUDA_MODO.adubo()) : plantar(onde);
  if (l.parte >= 1) return colher(onde);
  if (modo === 'adubo') return agir('adubar', onde, () => t('Adubo usado: adiantou 2 horas.', 'Fertilizer used: 2 hours ahead.'));
  const espera = (x) => tempo(R.esperaDe({ falta: x.falta, agua: x.agua }, 0));
  if (l.molhada) return dizer(t(`${nomeCafe(l.c)}: pronto em ${espera(l)}. Ainda está molhado.`, `${nomeCafe(l.c)}: ready in ${espera(l)}. Still wet.`));
  return agir('regar', onde, (r) => { const x = r.fazenda.lotes.find((k) => k.x === b.x && k.y === b.y), h = Math.round(x.agua / 3600); return t(`Regado por ${h} horas. Pronto em ${espera(x)}.`, `Watered for ${h} hours. Ready in ${espera(x)}.`); });
}
async function plantar(onde) {
  const id = mao;
  await agir('plantar', { ...onde, cafe: id }, (r) => t(`Plantou ${nomeCafe(id)}${r.n > 1 ? ` em ${r.n} lotes` : ''}. Regue para crescer em dobro.`, `Planted ${nomeCafe(id)}${r.n > 1 ? ` on ${r.n} plots` : ''}. Water it to grow twice as fast.`));
  if (M && mao !== R.ARABICA && !M.sementes[mao]) { mao = R.ARABICA; desenhar(); }
}
async function colher(onde) {
  const r = await agir('colher', onde, (x) => (x.pes === 1 && x.lista.length === 1 ? t(`Colheu ${sacasTxt(x.sacas)} de ${nomeCafe(x.cafe)}.`, `Harvested ${sacasTxt(x.sacas)} of ${nomeCafe(x.cafe)}.`) : t(`Colheu ${sacasTxt(x.sacas)}.`, `Harvested ${sacasTxt(x.sacas)}.`)) + (x.sementes ? t(` Guardou ${x.sementes} sementes.`, ` Kept ${x.sementes} seeds.`) : ''));
  if (r) mapa.voar(r.lista);
}
$('fz-tudo-colher').onclick = () => colher({ todos: true });
$('fz-tudo-regar').onclick = () => agir('regar', { todos: true }, (r) => t(`Regou ${r.n} ${r.n === 1 ? 'planta' : 'plantas'}.`, `Watered ${r.n} ${r.n === 1 ? 'plant' : 'plants'}.`));
$('fz-tudo-plantar').onclick = () => plantar({ todos: true });
$('fz-mais').onclick = () => mapa.aproximar(1.3); $('fz-menos').onclick = () => mapa.aproximar(1 / 1.3);
$('fz-ver-vila').onclick = () => mapa.verVila();
$('fz-vila-mapa').onclick = () => { mapa.verVila(); verMapa(); };
let inteira = false;
$('fz-ver').onclick = () => { inteira = !inteira; mapa.enquadrar(inteira); };
// tela cheia: o jogo cobre a página inteira (sem usar a tela cheia do navegador, que o iPhone não tem)
function telaCheia(sim) {
  const era = $('fz-jogo').classList.contains('cheia'); if (era === sim) return;
  $('fz-jogo').classList.toggle('cheia', sim); document.documentElement.classList.toggle('fz-sem-rolar', sim);
  const b = $('fz-cheia'), nome = sim ? t('Sair da tela cheia', 'Exit full screen') : t('Tela cheia', 'Full screen');
  b.setAttribute('aria-pressed', String(sim)); b.setAttribute('aria-label', nome); b.title = nome;
  requestAnimationFrame(() => requestAnimationFrame(() => mapa.enquadrar(inteira = false)));
}
$('fz-cheia').onclick = () => telaCheia(!$('fz-jogo').classList.contains('cheia'));
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  if (M && modo !== 'cuidar') usar('cuidar'); else telaCheia(false);
});

const verMapa = () => $('fz-cena').scrollIntoView({ block: 'center' });
async function visitar(conta) {
  modo = 'cuidar'; pondo = movendo = tinta = null; mapa.fantasma(null); mapa.soChao(false);
  try { V = await chamar('/api/fazenda/ver/' + conta); recebida = performance.now(); if (M) { const m = await chamar('/api/fazenda/minha'); M = m; } dizer(''); desenhar(); verMapa(); } catch (e) { dizer(e.message, true); }
}
async function voltar() { V = null; await atualizar(); }

let pagando = false;
async function recarregar(grao) {
  if (pagando) return;
  pagando = true; desenhar();
  try {
    const h = await queimar({ grao, ref: M.ref, antes: M.queimado, dizer: (x) => { dizer(x); desenhar(); }, pergunta: t(`Queimar ${inteiro(grao)} GRAO para usar na fazenda?\n\nSerá usado só no jogo: não dá para tirar de volta.`, `Burn ${inteiro(grao)} GRAO to use on the farm?\n\nIt is only for the game: it cannot be taken back.`) });
    if (!h) dizer('');
  } catch (e) { dizer(motivo(e), true); }
  pagando = false; if (M) desenhar(); // daqui em diante, `verPagamento` avisa quando entrar
}
/** O servidor já leu o pagamento que estava em andamento? */
function verPagamento() {
  const a = M && andamento(M.ref);
  if (!a || !(M.queimado > a.antes)) return;
  esquecer(M.ref);
  dizer(t(`Pronto: ${inteiro(M.queimado - a.antes)} GRAO entraram na fazenda. Agora ela tem ${inteiro(M.grao)}.`, `Done: ${inteiro(M.queimado - a.antes)} GRAO added to the farm. It now has ${inteiro(M.grao)}.`));
}
setInterval(() => { if (!document.hidden && !ocupado && !V && M && andamento(M.ref)) atualizar().catch(() => {}); }, 4000);

// ------------------------------------------------------------------ painel
const linhaCafe = (id, extra) => el('span', { class: 'fz-cafe' }, html('span', {}, icone(id)), el('span', {}, el('strong', {}, nomeCafe(id)), el('small', { class: 'suave' }, extra)));
const resumoCafe = (id) => t(`${tempo(R.duracao(id))}, rende ${R.sacasDe(id)}`, `${tempo(R.duracao(id))}, yields ${R.sacasDe(id)}`);
const minhasSementes = () => [[R.ARABICA, null], ...Object.entries(M.sementes).sort((a, b) => R.raridade(b[0]) - R.raridade(a[0]))];

const ABAS = {
  sementes: () => [el('p', { class: 'suave' }, t('Escolha a semente e toque num lote vazio, ou em Plantar tudo.', 'Choose a seed and tap an empty plot, or Plant all.')),
    el('div', { class: 'fz-lista' }, ...minhasSementes().map(([id, n]) => el('button', { type: 'button', class: 'fz-opcao', 'data-semente': id, 'aria-pressed': String(mao === id), onclick: () => { mao = id; usar('cuidar'); } },
      linhaCafe(id, resumoCafe(id)), el('span', { class: 'fz-preco' }, n === null ? t('grátis', 'free') : `× ${n}`))))],
  cruzar: () => {
    const sel = (k) => { const s = el('select', { id: 'fz-cruz-' + k, 'aria-label': t(k ? 'Segundo café' : 'Primeiro café', k ? 'Second coffee' : 'First coffee'), onchange: () => { cruz[k] = s.value; achado = null; desenhar(); } }, el('option', { value: '' }, t('Escolha…', 'Choose…')), ...minhasSementes().map(([id, n]) => el('option', { value: id }, nomeCafe(id) + (n === null ? '' : ` (${n})`)))); if (cruz[k] && (cruz[k] === R.ARABICA || M.sementes[cruz[k]])) s.value = cruz[k]; else cruz[k] = null; return s; };
    const campos = [0, 1].map((k) => { const s = sel(k); return el('div', { class: 'fz-pai' }, html('span', {}, cruz[k] ? icone(cruz[k]) : '<svg class="fz-ico" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="17" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="5 5" opacity=".4"/></svg>'), s); });
    const pode = cruz[0] && cruz[1] && cruz[0] !== cruz[1] && M.sacas >= R.SACAS_CRUZAR;
    return [el('p', { class: 'suave' }, t(`Junte dois cafés e nasce uma semente que mistura os dois. Existem ${R.TOTAL_CAFES}; quem descobre um que ninguém tinha dá o nome dele para sempre.`, `Join two coffees and get a seed that mixes both. There are ${R.TOTAL_CAFES}; whoever discovers one nobody had names it forever.`)),
      el('div', { class: 'fz-pais' }, campos[0], el('span', { 'aria-hidden': 'true' }, '+'), campos[1]),
      el('button', { type: 'button', class: 'botao largo', id: 'fz-cruzar', ...(pode ? {} : { disabled: '' }), onclick: async () => { const r = await agir('cruzar', { a: cruz[0], b: cruz[1] }, () => ''); if (r) { achado = r; desenhar(); } } }, t(`Cruzar por ${R.SACAS_CRUZAR} sacas`, `Cross for ${R.SACAS_CRUZAR} bags`)),
      ...(achado ? [cartaoAchado()] : []), ...semNome()];
  },
  loja: () => {
    const est = G.estacao, guardados = Object.entries(M.guardados);
    return [...(guardados.length ? [el('h3', {}, t('Guardados: pôr de novo é grátis', 'Stored: placing again is free')), el('div', { class: 'fz-lista' }, ...guardados.map(([id, n]) => opcao({ id: 'guardado-' + id, desenho: iconeDe(id), nome: nomeCoisa(id), preco: `× ${n}`, fazer: () => pegar(id) })))] : []),
      el('h3', {}, t('Rendem todo dia', 'Pay every day')),
      el('div', { class: 'fz-lista' }, ...['galinha', 'laranjeira', 'mangueira', 'vaca'].map((id) => itemMapa(id, t(`${sacasTxt(R.COISAS[id].rende)} por dia; no pomar, o dobro`, `${sacasTxt(R.COISAS[id].rende)} a day; double in the orchard`)))),
      el('h3', {}, t('Enfeites', 'Decorations')),
      el('div', { class: 'fz-lista duas' }, ...['caminho', 'cerca', 'flores', 'arvore', 'banco', 'espantalho', 'poco'].map((id) => itemMapa(id))),
      el('h3', {}, t('Com GRAO', 'With GRAO')),
      el('div', { class: 'fz-recarga' }, el('strong', {}, t(`${inteiro(M.grao)} GRAO na fazenda`, `${inteiro(M.grao)} GRAO on the farm`)),
        el('p', { class: 'suave' }, t('Para pôr mais, você queima GRAO da carteira deste site (sem taxa) ou da MetaMask. Ele é destruído e vira crédito aqui, que não volta para a carteira.', 'To add more, you burn GRAO from this site\'s wallet (no fee) or from MetaMask. It is destroyed and becomes credit here, which cannot go back to the wallet.')),
        andamento(M.ref) ? avisoAndamento(M.ref, { aqui: pagando, liberar: desenhar }) : el('div', { class: 'botoes' }, ...R.RECARGAS.map((n) => el('button', { type: 'button', class: 'botao secundario pequeno', ...(pagando ? { disabled: '' } : {}), 'data-recarga': String(n), onclick: () => recarregar(n) }, inteiro(n) + ' GRAO')))),
      el('div', { class: 'fz-lista' }, compra('adubo', R.ADUBO_LOJA.preco, SACO, t(`${R.ADUBO_LOJA.qtd} adubos`, `${R.ADUBO_LOJA.qtd} fertilizers`)), ...['ipe', 'lago', 'trator'].map((id) => itemMapa(id))),
      el('h3', {}, t(`Só na estação: ${t(...ESTACAO[est.id])}`, `This season only: ${t(...ESTACAO[est.id])}`)),
      el('div', { class: 'fz-lista' }, compra('semente-estacao', R.PRECO_SEMENTE_ESTACAO, icone(est.semente), t('2 sementes da estação', '2 season seeds')), itemMapa(est.enfeite))];
  },
  construir: () => {
    const k = M.casa, cor = { parede: k.parede, telhado: k.telhado, porta: k.porta, ...tinta }, mudou = ['parede', 'telhado', 'porta'].some((x) => cor[x] !== k[x]), custo = R.CASA_CUSTO[k.nivel - 1];
    const cores = (parte, nome) => el('div', { class: 'fz-cores', role: 'group', 'aria-label': nome }, el('span', {}, nome), ...TINTAS[parte].map((c, i) => el('button', { type: 'button', style: 'background:' + c, 'data-cor': `${parte}-${i}`, 'aria-pressed': String(cor[parte] === i), 'aria-label': `${nome} ${i + 1}`, onclick: () => { tinta = { ...cor, [parte]: i }; desenhar(); } })));
    return [el('h3', {}, t(`Casa, tamanho ${k.nivel} de ${R.CASA_CUSTO.length + 1}`, `House, size ${k.nivel} of ${R.CASA_CUSTO.length + 1}`)),
      ...(custo ? [opcao({ id: 'ampliar', desenho: iconeDe(`casa:${k.nivel + 1}:${cor.parede}:${cor.telhado}:${cor.porta}`), nome: t('Ampliar a casa', 'Expand the house'), preco: sacasTxt(custo), falta: M.sacas < custo, fazer: () => agir('casa', { ampliar: true }, () => t('A casa cresceu!', 'The house grew!')) })] : [el('p', { class: 'suave' }, t('A casa já está no maior tamanho.', 'The house is already at its largest.'))]),
      cores('parede', t('Parede', 'Walls')), cores('telhado', t('Telhado', 'Roof')), cores('porta', t('Porta', 'Door')),
      ...(mudou ? [el('div', { class: 'fz-pintar' }, el('button', { type: 'button', class: 'botao', id: 'fz-pintar', ...(M.sacas < R.PINTURA ? { disabled: '' } : {}), onclick: async () => { const c = cor; if (await agir('casa', c, () => t('Casa pintada.', 'House painted.'))) { tinta = null; desenhar(); } } }, t(`Pintar por ${sacasTxt(R.PINTURA)}`, `Paint for ${sacasTxt(R.PINTURA)}`)), el('button', { type: 'button', class: 'botao secundario', onclick: () => { tinta = null; desenhar(); } }, t('Desfazer', 'Undo')))] : []),
      el('h3', {}, t('Terra', 'Land')),
      el('div', { class: 'fz-lista' },
        opcao({ id: 'arar', desenho: iconeDe('terra:0'), nome: t('Novo lote', 'New plot'), sub: t(`você tem ${inteiro(M.lotes.length)}, sem limite`, `you have ${inteiro(M.lotes.length)}, no limit`), preco: sacasTxt(R.custoLote(M.lotes.length)), falta: M.sacas < R.custoLote(M.lotes.length), marcado: modo === 'arar', fazer: () => { usar('arar', { recado: AJUDA_MODO.arar() }); verMapa(); } }),
        opcao({ id: 'terreno', desenho: iconeDe('arvore'), nome: t('Aumentar o terreno', 'Expand the land'), sub: t(`de ${M.T} × ${M.T} para ${M.T + R.TERRENO_PASSO} × ${M.T + R.TERRENO_PASSO}`, `from ${M.T} × ${M.T} to ${M.T + R.TERRENO_PASSO} × ${M.T + R.TERRENO_PASSO}`), preco: sacasTxt(R.custoTerreno(M.T)), falta: M.sacas < R.custoTerreno(M.T), fazer: () => agir('terreno', {}, () => t('Terreno maior!', 'More land!')).then((r) => r && mapa.enquadrar()) })),
      el('h3', {}, t('Áreas novas', 'New areas')),
      el('div', { class: 'fz-lista' }, ...Object.entries(R.ZONAS).map(([id, z]) => { const minha = M.zonas.includes(id), preso = M.descobertas < (z.descobertas || 0); return opcao({ id: 'zona-' + id, desenho: iconeDe({ morro: 'mato', rio: 'lago', pomar: 'laranjeira' }[id]), nome: t(...ZONA[id]), sub: preso && !minha ? t(`descubra ${z.descobertas} cafés antes`, `discover ${z.descobertas} coffees first`) : t(...ZONA_TXT[id]), preco: minha ? t('já é sua', 'yours') : sacasTxt(z.sacas), falta: minha || preso || M.sacas < z.sacas, fazer: () => agir('zona', { zona: id }, () => t(`${t(...ZONA[id])}: agora é seu.`, `${t(...ZONA[id])}: now yours.`)).then((r) => { if (r) { const [a, b, c, d] = R.cantos(id, M.T); mapa.centrar((a + c) / 2, (b + d) / 2); } }) }); })),
      el('h3', {}, t('Terreiro', 'Drying yard')), ...terreiro()];
  },
  vizinhos: () => [el('p', { class: 'suave' }, t('Visite para regar as plantas do vizinho (ele colhe antes e você ganha 1 saca) ou dar uma semente de presente.', 'Visit to water a neighbour\'s plants (they harvest sooner and you get 1 bag) or to give a seed.')), listaVizinhos()],
};
const SACO = '<svg class="fz-ico" viewBox="0 0 48 48" aria-hidden="true"><path d="M14 14h20q10 28 0 30H14q-10-2 0-30z" fill="#7a5a3a"/><path d="M14 14l-3-8h26l-3 8z" fill="#96724d"/><path d="M24 22q9 6 0 15-9-9 0-15z" fill="#63b84f"/></svg>';
/** Uma linha da loja ou da construção. */
function opcao({ id, desenho, nome, sub, preco, falta, marcado, fazer }) {
  return el('button', { type: 'button', class: 'fz-opcao', 'data-item': id, ...(marcado === undefined ? {} : { 'aria-pressed': String(marcado) }), ...(falta ? { disabled: '' } : {}), onclick: fazer }, el('span', { class: 'fz-cafe' }, html('span', {}, desenho), el('span', {}, el('strong', {}, nome), ...(sub ? [el('small', { class: 'suave' }, sub)] : []))), el('span', { class: 'fz-preco' }, preco));
}
function pegar(id) { usar('colocar', { item: id, recado: t(`Toque no mapa onde quer pôr: ${nomeCoisa(id)}.`, `Tap the map where you want it: ${nomeCoisa(id)}.`) }); verMapa(); }
function itemMapa(id, sub) {
  const k = R.COISAS[id], grao = k.moeda === 'grao', preco = R.precoDe(id, quantos(id)), nivel = k.nivel && M.nivel < k.nivel;
  return opcao({ id, desenho: iconeDe(id), nome: nomeCoisa(id), sub: nivel ? t(`a partir do nível ${k.nivel}`, `from level ${k.nivel}`) : sub, preco: grao ? inteiro(preco) + ' GRAO' : sacasTxt(preco), falta: nivel || (k.unico && quantos(id)) || (grao ? M.grao : M.sacas) < preco, marcado: modo === 'colocar' && pondo === id, fazer: () => pegar(id) });
}
const compra = (id, preco, desenho, nome) => opcao({ id, desenho, nome, preco: inteiro(preco) + ' GRAO', falta: M.grao < preco, fazer: () => agir('comprar', { item: id }, () => t(`${nome}: agora é seu.`, `${nome}: now yours.`)) });
function terreiro() {
  const intro = el('p', { class: 'suave' }, t(`Sacas postas para secar voltam em ${R.TORRA_S / 3600} horas com metade a mais.`, `Bags left to dry come back in ${R.TORRA_S / 3600} hours with half as many again.`));
  if (!quantos('terreiro')) return [intro, el('div', { class: 'fz-lista' }, itemMapa('terreiro'))];
  if (M.torra) {
    const falta = M.torra.falta - mapa.passou();
    return [falta > 0 ? el('p', { id: 'fz-secando' }, t(`Secando ${sacasTxt(M.torra.n)}: pronto em ${tempo(falta)}, volta com ${R.torrado(M.torra.n)}.`, `Drying ${sacasTxt(M.torra.n)}: ready in ${tempo(falta)}, comes back as ${R.torrado(M.torra.n)}.`))
      : el('button', { type: 'button', class: 'botao largo', id: 'fz-torrar', onclick: () => agir('torrar', {}, (r) => t(`O café secou: ${sacasTxt(r.saiu)}.`, `The coffee dried: ${sacasTxt(r.saiu)}.`)) }, t(`Recolher ${sacasTxt(R.torrado(M.torra.n))}`, `Collect ${sacasTxt(R.torrado(M.torra.n))}`))];
  }
  const max = Math.min(M.sacas, R.torraMax(M.lotes.length));
  return [intro, el('button', { type: 'button', class: 'botao largo', id: 'fz-torrar', ...(max < 2 ? { disabled: '' } : {}), onclick: () => agir('torrar', { n: max }, () => t('Sacas no terreiro. Volte em 4 horas.', 'Bags in the yard. Come back in 4 hours.')) }, max < 2 ? t('Faltam sacas para secar', 'Not enough bags to dry') : t(`Secar ${sacasTxt(max)}`, `Dry ${sacasTxt(max)}`))];
}
function cartaoAchado() {
  const { cafe, novo } = achado, c = cafes.get(cafe);
  return el('div', { class: 'fz-achado' }, html('span', {}, icone(cafe)), el('div', {}, el('strong', {}, novo ? t('Você descobriu um café novo!', 'You discovered a new coffee!') : t(`Nasceu: ${nomeCafe(cafe)}`, `You got: ${nomeCafe(cafe)}`)),
    el('p', { class: 'suave' }, t(...CLASSE[R.classe(cafe)]) + ' · ' + resumoCafe(cafe) + (!novo && c?.conta ? t(' · descoberto por ', ' · discovered by ') + (c.de || curto(c.conta)) : ''))));
}
function semNome() {
  return [...cafes.values()].filter((c) => c.conta === M.conta && !c.nome).slice(0, 3).map((c) => {
    const i = el('input', { type: 'text', maxlength: '20', id: 'fz-nome-' + c.numero, autocomplete: 'off' });
    return el('form', { class: 'fz-batizar', onsubmit: (ev) => { ev.preventDefault(); const nome = i.value.trim(); if (nome && confirm(t(`Dar o nome "${nome}" a este café? Depois não dá para trocar.`, `Name this coffee "${nome}"? It cannot be changed later.`))) agir('nomear', { cafe: c.id, nome }, () => t(`Pronto: o nome é ${nome}, para sempre.`, `Done: its name is ${nome}, forever.`)); } },
      el('label', { for: i.id }, html('span', {}, icone(c.id)), t(`Dê um nome ao seu café nº ${c.numero}`, `Name your coffee no. ${c.numero}`)), el('div', {}, i, el('button', { type: 'submit', class: 'botao' }, t('Dar o nome', 'Name it'))));
  });
}
function listaVizinhos() {
  const l = G.lista.filter((f) => f.conta !== M?.conta);
  if (!l.length) return el('p', {}, t('Ainda não há outras fazendas.', 'There are no other farms yet.'));
  return el('ol', { class: 'fz-vizinhos' }, ...l.map((f) => el('li', {}, el('span', {}, el('strong', { title: f.conta }, quem(f)), el('small', { class: 'suave' }, t(`Descobertas: ${inteiro(f.descobertas)}. Colheitas: ${inteiro(f.colheitas)}.`, `Discoveries: ${inteiro(f.descobertas)}. Harvests: ${inteiro(f.colheitas)}.`))), el('button', { type: 'button', class: 'botao secundario pequeno', 'data-visitar': f.conta, onclick: () => visitar(f.conta) }, t('Visitar', 'Visit')))));
}
function painelVisita() {
  const minhas = M ? Object.keys(M.sementes) : [], s = el('select', { id: 'fz-presente', 'aria-label': t('Semente para dar', 'Seed to give') }, ...minhas.map((id) => el('option', { value: id }, `${nomeCafe(id)} (${M.sementes[id]})`)));
  const eMinha = M && V.conta === M.conta;
  return [el('h2', {}, t('Fazenda de ', 'Farm of ') + quem(V)), el('p', { class: 'suave' }, t(`${inteiro(V.descobertas)} cafés descobertos, ${inteiro(V.colheitas)} colheitas, ${inteiro(V.dias)} dias de mineração.`, `${inteiro(V.descobertas)} coffees discovered, ${inteiro(V.colheitas)} harvests, ${inteiro(V.dias)} days mining.`)),
    ...(M && !eMinha ? [el('button', { type: 'button', class: 'botao largo', id: 'fz-ajudar', onclick: async () => { const c = V.conta; const r = await agir('ajudar', { conta: c }, (x) => t(`Você regou ${x.regadas} ${x.regadas === 1 ? 'planta' : 'plantas'} e ganhou 1 saca.`, `You watered ${x.regadas} ${x.regadas === 1 ? 'plant' : 'plants'} and got 1 bag.`)); if (r) { V = await chamar('/api/fazenda/ver/' + c); recebida = performance.now(); desenhar(); } } }, t('Regar as plantas', 'Water the plants')),
      ...(minhas.length ? [el('div', { class: 'fz-dar' }, s, el('button', { type: 'button', class: 'botao secundario', id: 'fz-dar', onclick: () => agir('presentear', { conta: V.conta, cafe: s.value }, () => t('Presente entregue.', 'Gift delivered.')) }, t('Dar de presente', 'Give it')))] : [])] : []),
    el('button', { type: 'button', class: 'botao secundario largo', id: 'fz-voltar', onclick: voltar }, M ? t('Voltar para a minha fazenda', 'Back to my farm') : t('Voltar', 'Back'))];
}
const AVISO = {
  ajuda: (a) => t(`${quem({ nome: a.nome, conta: a.de })} regou ${a.n} ${a.n === 1 ? 'planta sua' : 'plantas suas'}.`, `${quem({ nome: a.nome, conta: a.de })} watered ${a.n} of your plants.`),
  presente: (a) => t(`${quem({ nome: a.nome, conta: a.de })} deu a você uma semente de ${nomeCafe(a.cafe)}.`, `${quem({ nome: a.nome, conta: a.de })} gave you a ${nomeCafe(a.cafe)} seed.`),
  mineracao: (a) => t(`Sua mineração rendeu ${a.n} ${a.n === 1 ? 'adubo' : 'adubos'}.`, `Your mining earned ${a.n} fertilizer.`),
  meta: (a) => t(`A vila bateu a meta: você ganhou ${a.n} adubos.`, `The village reached its goal: you got ${a.n} fertilizers.`),
};

function desenharVila() {
  const v = G.vila, p = Math.min(1, v.colhidas / v.meta), i = obraAtual(v.obras, v.batida);
  $('fz-vila').innerHTML = iconeDe('obra:' + i);
  $('fz-vila-titulo').textContent = v.batida ? t(`Pronto: a vila construiu ${OBRAS[i][0]}`, `Done: the village built ${OBRAS[i][1]}`) : t(`Esta semana: construir ${OBRAS[i][0]}`, `This week: build ${OBRAS[i][1]}`);
  $('fz-barra').style.width = `${p * 100}%`;
  $('fz-vila-txt').textContent = t(`${inteiro(v.colhidas)} de ${inteiro(v.meta)} sacas, ${v.pessoas} ${v.pessoas === 1 ? 'pessoa' : 'pessoas'} colhendo. Acaba em ${tempo(v.acabaEm - G.agora)}.`, `${inteiro(v.colhidas)} of ${inteiro(v.meta)} bags, ${v.pessoas} ${v.pessoas === 1 ? 'person' : 'people'} harvesting. Ends in ${tempo(v.acabaEm - G.agora)}.`)
    + (M ? t(` Você colheu ${inteiro(M.semana)}.`, ` You harvested ${inteiro(M.semana)}.`) : '');
}
function desenharCatalogo() {
  const l = [...cafes.values()];
  $('fz-cat-n').textContent = t(`${inteiro(l.length)} de ${inteiro(R.TOTAL_CAFES)} descobertos`, `${inteiro(l.length)} of ${inteiro(R.TOTAL_CAFES)} discovered`);
  $('fz-catalogo').replaceChildren(...(catTodos ? l : l.slice(0, 12)).map((c) => el('div', { class: 'fz-ficha c' + R.classe(c.id) }, html('span', {}, icone(c.id)), el('strong', {}, nomeCafe(c.id)), el('small', { class: 'suave' }, t(...CLASSE[R.classe(c.id)])), el('small', { class: 'suave' }, c.conta ? t('por ', 'by ') + (c.de || curto(c.conta)) : t('já existia', 'original')),
    ...(M?.criador && c.conta && c.nome ? [el('button', { type: 'button', class: 'botao secundario pequeno', onclick: () => confirm(`Apagar o nome "${c.nome}"?`) && agir('apagar-nome', { cafe: c.id }).then(lerCafes).then(desenhar) }, t('Apagar nome', 'Remove name'))] : []))));
  $('fz-cat-mais').classList.toggle('oculto', catTodos || l.length <= 12);
}
$('fz-cat-mais').onclick = () => { catTodos = true; desenharCatalogo(); };

function desenhar() {
  verPagamento();
  if (!G) return;
  desenharCena(); desenharTudo(); desenharVila(); desenharCatalogo();
  $('fz-estacao').textContent = t(`${t(...ESTACAO[G.estacao.id])}: acaba em ${tempo(G.estacao.acabaEm - G.agora)}`, `${t(...ESTACAO[G.estacao.id])}: ends in ${tempo(G.estacao.acabaEm - G.agora)}`);
  const p = $('fz-painel'), rolagem = scrollY, f = document.activeElement, marca = p.contains(f) && ['item', 'aba', 'semente', 'cor'].filter((k) => f.dataset?.[k]).map((k) => `[data-${k}="${f.dataset[k]}"]`)[0];
  $('fz-numeros').classList.toggle('oculto', !M); $('fz-modos').classList.toggle('oculto', !M || Boolean(V)); $('fz-avisos-caixa').classList.toggle('oculto', !M?.avisos.length);
  if (M) {
    for (const [id, n] of [['sacas', M.sacas], ['adubo', M.adubo], ['nivel', M.nivel], ['descobertas', M.descobertas], ['grao', M.grao]]) $('fz-n-' + id).textContent = inteiro(n);
    $('fz-mina').textContent = t(`Nível ${M.nivel + 1} em mais ${inteiro(R.colheitasDoNivel(M.nivel + 1) - M.colheitas)} ${R.colheitasDoNivel(M.nivel + 1) - M.colheitas === 1 ? 'pé colhido' : 'pés colhidos'}. `, `Level ${M.nivel + 1} after ${inteiro(R.colheitasDoNivel(M.nivel + 1) - M.colheitas)} more ${R.colheitasDoNivel(M.nivel + 1) - M.colheitas === 1 ? 'plant' : 'plants'} harvested. `) + (M.adubo >= R.ADUBO_MAX ? t(`Você já tem ${R.ADUBO_MAX} ou mais adubos: a mineração só dá outros depois que você usar.`, `You already have ${R.ADUBO_MAX} or more fertilizers: mining gives more after you use some.`)
      : t(`Minerando, você ganha 1 adubo a cada ${R.BLOCOS_POR_ADUBO} blocos. Faltam ${Math.max(1, M.faltaBlocos)}.`, `While mining, you get 1 fertilizer every ${R.BLOCOS_POR_ADUBO} blocks. ${Math.max(1, M.faltaBlocos)} to go.`));
    $('fz-avisos').replaceChildren(...M.avisos.slice(0, 6).map((a) => el('li', {}, AVISO[a.tipo](a))));
    for (const b of $('fz-modos').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.modo === modo));
  }
  if (V) p.replaceChildren(...painelVisita());
  else if (!M) { const c = el('div', { id: 'fz-entrar' }); p.replaceChildren(c, el('h2', {}, t('Fazendas', 'Farms')), listaVizinhos()); mostrarEntrar(c, t('Comece a sua fazenda', 'Start your farm'), atualizar); } else {
    p.replaceChildren(el('div', { class: 'fz-abas', role: 'group', 'aria-label': t('Painel', 'Panel') }, ...[['sementes', t('Sementes', 'Seeds')], ['cruzar', t('Cruzar', 'Cross')], ['loja', t('Loja', 'Shop')], ['construir', t('Construir', 'Build')], ['vizinhos', t('Vizinhos', 'Neighbours')]].map(([id, n]) => el('button', { type: 'button', 'data-aba': id, 'aria-pressed': String(aba === id), onclick: () => { aba = id; tinta = null; desenhar(); } }, n))),
      ...ABAS[aba](), el('button', { type: 'button', class: 'fz-sair', onclick: async () => { await sair(); M = null; usar('cuidar'); await atualizar(); } }, t('Sair', 'Sign out') + ` (${quem(M)})`));
  }
  if (marca) p.querySelector(marca)?.focus({ preventScroll: true });
  scrollTo(scrollX, rolagem);
}
for (const b of $('fz-modos').querySelectorAll('button')) b.onclick = () => usar(b.dataset.modo, { recado: AJUDA_MODO[b.dataset.modo]() });

async function lerCafes() { const r = await chamar('/api/fazenda/cafes'); cafes = new Map(r.lista.map((c) => [c.id, c])); }
async function atualizar() {
  const [g, m] = await Promise.all([chamar('/api/fazenda'), temSessao() ? chamar('/api/fazenda/minha').catch((e) => { if (e.status === 401) return null; throw e; }) : null, lerCafes()]);
  G = g; M = m; if (!V) recebida = performance.now();
  desenhar();
}
/** Primeira carga: se falhar, a pessoa pode tentar de novo sem recarregar a página. */
async function comecar() {
  dizer(''); // antes: a carga pode trazer a notícia de um pagamento que entrou
  try { await atualizar(); } catch (e) {
    $('fz-painel').replaceChildren(el('p', {}, t('Não consegui abrir a fazenda agora.', 'Could not open the farm right now.')), el('button', { type: 'button', class: 'botao', id: 'fz-denovo', onclick: comecar }, t('Tentar de novo', 'Try again')));
    dizer(e.message, true);
  }
}
comecar();
setInterval(() => { if (!document.hidden && G) desenharTudo(); }, 2000);
setInterval(() => { const a = document.activeElement; if (!document.hidden && !ocupado && !V && !movendo && !tinta && !(a && /INPUT|SELECT/.test(a.tagName))) atualizar().catch(() => {}); }, 60_000);
