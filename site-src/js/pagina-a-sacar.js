// Saldos a sacar: o que cada carteira minerou e ainda não sacou (/api/a-sacar).
import { $, pedir, estado, formatarGrao, inteiro, el, t, LOCALE, link, carregarApelidos, nomeOuEndereco } from './util.js';
import { haQuanto } from './ranking-comum.js';

const POR_PAGINA = 20;
const PARADA = 7 * 86400;
let dados = null; // { r, ap, criador }
let filtro = 'todos', busca = '', pagina = 1;

const escrever = (id, txt) => { $(id).textContent = txt; };
const valor = (wei) => { const v = BigInt(wei); return v > 0n && v < 10n ** 18n ? t('menos de 1', 'less than 1') : formatarGrao(v, 0); };

function situacao(l) {
  if (l.online) return el('span', { class: 'rk-minerando' }, el('i', { class: 'rk-pulso', 'aria-hidden': 'true' }), t('minerando', 'mining'));
  return el('span', { class: 'g-parado' }, l.ultimaVez ? t('parou há ', 'stopped ') + haQuanto(l.ultimaVez) + t('', ' ago') : t('parado', 'stopped'));
}

function resumo() {
  const { r } = dados;
  for (const [id, v] of [['s-total', r.total], ['s-pronto', r.pronto], ['s-esperando', r.esperando]]) escrever(id, formatarGrao(v, 0));
  escrever('s-carteiras', inteiro(r.carteiras));
  const agora = Date.now() / 1000;
  const paradas = r.lista.filter((l) => !l.online && l.ultimaVez && agora - l.ultimaVez >= PARADA).length;
  escrever('s-carteiras-extra', t(`${inteiro(paradas)} sem minerar há 7 dias ou mais`, `${inteiro(paradas)} idle for 7 days or more`));
}

function tabela() {
  const { r, ap, criador } = dados;
  const agora = Date.now() / 1000;
  const q = busca.trim().toLowerCase();
  const linhas = r.lista
    .map((l, i) => ({ l, pos: i + 1 }))
    .filter(({ l }) => filtro === 'todos' || (filtro === 'agora' ? l.online : !l.online && l.ultimaVez && agora - l.ultimaVez >= PARADA))
    .filter(({ l }) => !q || l.conta.includes(q) || (ap[l.conta] || '').toLowerCase().includes(q));
  const soma = linhas.reduce((s, { l }) => s + BigInt(l.falta), 0n);
  escrever('s-contagem', t(`${inteiro(linhas.length)} de ${inteiro(r.carteiras)} carteiras · ${formatarGrao(soma, 0)} GRAO`, `${inteiro(linhas.length)} of ${inteiro(r.carteiras)} wallets · ${formatarGrao(soma, 0)} GRAO`));
  const paginas = Math.max(1, Math.ceil(linhas.length / POR_PAGINA));
  pagina = Math.min(Math.max(1, pagina), paginas);
  $('s-paginacao').hidden = paginas < 2;
  escrever('s-pagina', t(`página ${inteiro(pagina)} de ${inteiro(paginas)}`, `page ${inteiro(pagina)} of ${inteiro(paginas)}`));
  $('s-anterior').disabled = pagina <= 1;
  $('s-proxima').disabled = pagina >= paginas;
  $('s-lista').replaceChildren(...linhas.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA).map(({ l, pos }) => el('tr', { class: l.online ? 'rk-online' : '' },
      el('td', { class: 'rk-pos' }, String(pos)),
      el('td', {}, el('div', { class: 'rk-quem' },
        el('a', { class: 'rk-nome', href: link('/livro') + '?conta=' + l.conta, title: t('Ver as movimentações desta carteira no Livro', 'See this wallet in the Ledger') }, nomeOuEndereco(l.conta, ap)),
        ...(criador && l.conta === criador ? [el('span', { class: 'pilula-criador' }, t('criador', 'creator'))] : []))),
      el('td', {}, situacao(l)),
      el('td', { class: 'dir rk-menos' }, valor(l.sacado)),
      el('td', { class: 'dir rk-menos' }, valor(l.esperando)),
      el('td', { class: 'dir as-pronto' }, el('span', { class: 'as-rotulo' }, t('pronto: ', 'ready: ')), valor(l.pronto)),
      el('td', { class: 'dir rk-forte' }, valor(l.falta)),
    )));
  if (!linhas.length) $('s-lista').replaceChildren(el('tr', {}, el('td', { colspan: '7', class: 'suave' }, t('Nenhuma carteira com esse filtro.', 'No wallets match this filter.'))));
}

async function atualizar() {
  const [r, ap, e] = await Promise.all([pedir('/api/a-sacar'), carregarApelidos(), estado(true)]);
  dados = { r, ap: ap || {}, criador: e.criador };
  resumo();
  tabela();
  $('s-erro').hidden = true;
}

for (const b of document.querySelectorAll('#s-filtro button')) {
  b.onclick = () => {
    filtro = b.dataset.f;
    pagina = 1;
    for (const x of document.querySelectorAll('#s-filtro button')) x.setAttribute('aria-pressed', String(x === b));
    if (dados) tabela();
  };
}
$('s-busca').oninput = (ev) => { busca = ev.target.value; pagina = 1; if (dados) tabela(); };
for (const [id, passo] of [['s-anterior', -1], ['s-proxima', 1]]) {
  $(id).onclick = () => {
    if (!dados) return;
    pagina += passo;
    tabela();
    $('s-filtro').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  };
}

function tentar() { atualizar().catch(() => { if (!dados) $('s-erro').hidden = false; }); }
tentar();
setInterval(tentar, 30000);
