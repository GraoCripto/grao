import { $, pedir, estado, formatarGrao, inteiro, taxa, el, t, LOCALE, EN, link, carregarApelidos, nomeOuEndereco } from './util.js';
import { haQuanto, MEDALHAS, medalhas } from './ranking-comum.js';

const MAXIMO = 10_000_000_000;
const CORES = ['#0b8457', '#3b82f6', '#e8a33a', '#8b5cf6', '#ef4444', '#14b8a6', '#f97316', '#ec4899'];
const UM_DIA = 86400;
const POR_PAGINA = 20;

let dados = null; // { ranking, ap, e, saques, m, soma }
let filtro = 'todos';
let busca = '';
let pagina = 1;

const grao = (wei) => Number(BigInt(wei) / 10n ** 14n) / 1e4; // wei → número (4 casas)
const pct = (v, casas = 1) => (v == null || !isFinite(v) ? '—' : v.toLocaleString(LOCALE, { maximumFractionDigits: casas, minimumFractionDigits: v > 0 && v < 10 ? Math.min(casas, 1) : 0 }) + '%');
const compacto = (v) => v.toLocaleString(LOCALE, { notation: 'compact', maximumFractionDigits: 2 });
const escrever = (id, txt) => { const x = $(id); if (x) x.textContent = txt; };
const dinheiro = (v) => (v == null || !isFinite(v) ? '—' : (EN ? 'US$ ' : 'R$ ') + v.toLocaleString(LOCALE, { maximumFractionDigits: v < 10 ? 2 : 0, minimumFractionDigits: v < 10 ? 2 : 0 }));

function situacao(r) {
  if (r.online) return el('span', { class: 'rk-minerando', title: t(`minerando agora (bloco #${inteiro(r.ultimoBloco)})`, `mining now (block #${inteiro(r.ultimoBloco)})`) }, el('i', { class: 'rk-pulso', 'aria-hidden': 'true' }), t('minerando', 'mining'));
  return el('span', { class: 'g-parado', title: t(`último bloco: #${inteiro(r.ultimoBloco)}`, `last block: #${inteiro(r.ultimoBloco)}`) },
    r.ultimaVez ? t('parou há ', 'stopped ') + haQuanto(r.ultimaVez) + t('', ' ago') : t('parado', 'stopped'));
}

function nome(r) {
  const n = el('a', { class: 'rk-nome', href: link('/livro') + '?conta=' + r.conta, title: t('Ver as movimentações desta carteira no Livro', 'See this wallet in the Ledger') }, nomeOuEndereco(r.conta, dados.ap));
  return dados.e.criador && r.conta === dados.e.criador ? [n, el('span', { class: 'pilula-criador' }, t('criador', 'creator'))] : [n];
}

function valorHoje(total) {
  const p = EN ? dados.m?.precoUsd : dados.m?.precoBrl;
  return p != null ? dinheiro(grao(total) * p) : '—';
}

function resumo() {
  const { ranking, e, saques, soma } = dados;
  const agora = Date.now() / 1000;
  escrever('r-total', inteiro(ranking.length));
  escrever('r-agora', inteiro(ranking.filter((r) => r.online).length));
  const ex = $('r-agora-extra');
  ex.replaceChildren(el('span', { class: 'ao-vivo' }), t(`${inteiro(e.mineradores24h)} nas últimas 24 horas`, `${inteiro(e.mineradores24h)} in the last 24 hours`));
  const somaN = grao(soma);
  escrever('r-minerado', compacto(somaN));
  escrever('r-minerado-extra', t(`${pct((somaN / MAXIMO) * 100, 2)} dos 10 bilhões`, `${pct((somaN / MAXIMO) * 100, 2)} of the 10 billion`));
  escrever('r-velocidade', taxa(e.hashrateAgora));
  escrever('r-sacado', saques ? compacto(grao(saques.sacado)) : '—');
  escrever('r-sacado-extra', saques ? t(`em ${inteiro(saques.saques)} saques de ${inteiro(saques.contas)} carteiras`, `in ${inteiro(saques.saques)} withdrawals by ${inteiro(saques.contas)} wallets`) : '');
  escrever('r-recompensa', formatarGrao(e.proximaRecompensa, 0));
  const parte = (r) => (soma > 0n ? Number((BigInt(r.total) * 1_000_000n) / soma) / 10_000 : 0);
  if (ranking[0]) {
    escrever('r-maior', pct(parte(ranking[0])));
    $('r-maior-extra').replaceChildren(t('do total: ', 'of the total: '), nomeOuEndereco(ranking[0].conta, dados.ap));
    const top3 = ranking.slice(0, 3).reduce((s, r) => s + parte(r), 0);
    escrever('r-top3', pct(top3));
    escrever('r-top3-extra', ranking.length > 3 ? t(`os outros ${inteiro(ranking.length - 3)} dividem ${pct(100 - top3)}`, `the other ${inteiro(ranking.length - 3)} share ${pct(100 - top3)}`) : '');
  }
  escrever('r-novos', inteiro(ranking.filter((r) => r.primeiroBloco && e.blocos - r.primeiroBloco < 1440).length));
  escrever('r-novos-extra', t('começaram nas últimas 24 horas de blocos', 'started in the last 24 hours of blocks'));
  void agora;

  // barra da divisão
  const top = ranking.slice(0, CORES.length);
  const resto = ranking.slice(CORES.length).reduce((s, r) => s + parte(r), 0);
  const partes = top.map((r, i) => ({ r, cor: CORES[i], v: parte(r) }));
  $('r-barra').replaceChildren(...partes.map((p) => el('div', { style: `width:${p.v}%;background:${p.cor}`, title: `${pct(p.v)}` })),
    ...(resto > 0 ? [el('div', { class: 'rk-outros', style: `width:${resto}%`, title: pct(resto) })] : []));
  $('r-legenda').replaceChildren(...partes.map((p) => el('li', {}, el('i', { style: `background:${p.cor}` }), nomeOuEndereco(p.r.conta, dados.ap), el('b', {}, pct(p.v)))),
    ...(resto > 0 ? [el('li', {}, el('i', { class: 'rk-outros' }), t(`outros ${inteiro(ranking.length - CORES.length)}`, `${inteiro(ranking.length - CORES.length)} others`), el('b', {}, pct(resto)))] : []));

  // pódio
  const icones = ['🥇', '🥈', '🥉'];
  $('r-podio').replaceChildren(...ranking.slice(0, 3).map((r, i) => el('div', { class: `rk-podio-cartao rk-lugar-${i + 1}` },
    el('div', { class: 'rk-podio-topo' }, el('span', { class: 'rk-medalha' }, icones[i]), el('span', { class: 'rk-lugar' }, t(`${i + 1}º lugar`, ['1st', '2nd', '3rd'][i] + ' place')), situacao(r)),
    el('div', { class: 'rk-podio-nome' }, ...nome(r)),
    el('div', { class: 'rk-podio-valor' }, formatarGrao(r.total, 0), el('small', {}, ' GRAO')),
    el('div', { class: 'rk-podio-barra' }, el('div', { style: `width:${parte(r)}%` })),
    el('dl', { class: 'rk-podio-dados' },
      el('div', {}, el('dt', {}, t('Parte', 'Share')), el('dd', {}, pct(parte(r)))),
      el('div', {}, el('dt', {}, t('Blocos', 'Blocks')), el('dd', {}, inteiro(r.blocos))),
      el('div', {}, el('dt', {}, t('Vale hoje', 'Worth today')), el('dd', {}, valorHoje(r.total)))),
  )));
  return parte;
}

function tabela(parte) {
  const { ranking } = dados;
  const agora = Date.now() / 1000;
  const q = busca.trim().toLowerCase();
  const linhas = ranking
    .map((r, i) => ({ r, pos: i + 1 }))
    .filter(({ r }) => filtro === 'todos' || (filtro === 'agora' ? r.online : r.online || (r.ultimaVez && agora - r.ultimaVez < UM_DIA)))
    .filter(({ r }) => !q || r.conta.includes(q) || (dados.ap[r.conta] || '').toLowerCase().includes(q));
  escrever('r-contagem', t(`${inteiro(linhas.length)} de ${inteiro(ranking.length)} mineradores`, `${inteiro(linhas.length)} of ${inteiro(ranking.length)} miners`));
  const maior = ranking.length ? parte(ranking[0]) : 1;
  const paginas = Math.max(1, Math.ceil(linhas.length / POR_PAGINA));
  pagina = Math.min(Math.max(1, pagina), paginas);
  $('r-paginacao').hidden = paginas < 2;
  escrever('r-pagina', t(`página ${inteiro(pagina)} de ${inteiro(paginas)}`, `page ${inteiro(pagina)} of ${inteiro(paginas)}`));
  $('r-anterior').disabled = pagina <= 1;
  $('r-proxima').disabled = pagina >= paginas;
  const desta = linhas.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
  $('r-lista').replaceChildren(...desta.map(({ r, pos }) => el('tr', { class: r.online ? 'rk-online' : '' },
    el('td', { class: 'rk-pos' }, pos <= 3 ? ['🥇', '🥈', '🥉'][pos - 1] : String(pos)),
    el('td', { 'data-r': t('Minerador', 'Miner') }, el('div', { class: 'rk-quem' }, ...nome(r))),
    el('td', { 'data-r': t('Agora', 'Now') }, situacao(r)),
    el('td', { class: 'rk-medalhas', 'data-r': t('Medalhas', 'Badges') }, el('span', { class: 'medalhas' }, ...medalhas(r).map((m) => el('span', { class: 'medalha', title: m.dica }, m.icone + ' ' + m.nome)))),
    el('td', { class: 'dir rk-menos', 'data-r': t('Dias', 'Days') }, inteiro(r.dias)),
    el('td', { class: 'dir rk-menos', 'data-r': t('Blocos', 'Blocks') }, inteiro(r.blocos)),
    el('td', { class: 'dir rk-forte', 'data-r': 'GRAO' }, formatarGrao(r.total, 0)),
    el('td', { class: 'rk-parte', 'data-r': t('Parte', 'Share') }, el('div', { class: 'rk-parte-linha' }, el('div', { class: 'rk-parte-barra' }, el('div', { style: `width:${Math.max(1, (parte(r) / maior) * 100)}%` })), el('span', {}, parte(r) < 0.1 ? '< 0,1%'.replace(',', EN ? '.' : ',') : pct(parte(r))))),
    el('td', { class: 'dir rk-menos', 'data-r': t('Vale hoje', 'Worth today') }, valorHoje(r.total)),
  )));
  if (!linhas.length) $('r-lista').replaceChildren(el('tr', {}, el('td', { colspan: '9', class: 'suave' }, t('Nenhum minerador com esse filtro.', 'No miners match this filter.'))));
}

let parteFn = null;
async function atualizar() {
  const [ranking, ap, e, saques, m] = await Promise.all([
    pedir('/api/ranking?limite=5000'), carregarApelidos(), estado(true),
    pedir('/api/saques?limite=1').catch(() => null), pedir('/api/mercado').catch(() => null),
  ]);
  const soma = ranking.reduce((s, r) => s + BigInt(r.total), 0n);
  dados = { ranking, ap: ap || {}, e, saques, m, soma };
  parteFn = resumo();
  tabela(parteFn);
  $('r-erro').hidden = true;
}

for (const b of document.querySelectorAll('#r-filtro button')) {
  b.onclick = () => {
    filtro = b.dataset.f;
    pagina = 1;
    for (const x of document.querySelectorAll('#r-filtro button')) x.setAttribute('aria-pressed', String(x === b));
    if (dados) tabela(parteFn);
  };
}
$('r-busca').oninput = (ev) => { busca = ev.target.value; pagina = 1; if (dados) tabela(parteFn); };
for (const [id, passo] of [['r-anterior', -1], ['r-proxima', 1]]) {
  $(id).onclick = () => {
    if (!dados) return;
    pagina += passo;
    tabela(parteFn);
    $('r-filtro').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  };
}
$('r-legenda-medalhas').replaceChildren(...MEDALHAS.filter((m, i, a) => a.findIndex((x) => x.icone === m.icone) === i || !m.grupo)
  .map((m) => el('li', {}, `${m.icone} ${m.grupo === 'b' ? t('100, 1.000 e 10.000 blocos', '100, 1,000 and 10,000 blocks') : m.grupo === 'd' ? t('minerou em 7 e 30 dias diferentes', 'mined on 7 and 30 different days') : m.nome + ': ' + m.dica.toLowerCase()}`)));

function tentar() { atualizar().catch(() => { if (!dados) $('r-erro').hidden = false; }); }
tentar();
setInterval(tentar, 30000);
