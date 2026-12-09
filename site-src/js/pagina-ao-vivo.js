// Mineração ao vivo: desafio do minuto (real), hashes testados no navegador (demonstração, endereço
// 0x000…000, não manda nada), divisão do último bloco e corrente dos blocos (reais), registros no
// contrato até o saque (reais).
import { $, pedir, estado, formatarGrao, inteiro, taxa, el, curto, exploradorTx, t, LOCALE, link , carregarApelidos, nomeOuEndereco } from './util.js';
import { criarHasher, hexParaBytes, zerosIniciais } from '../../comum/hasher.js';

const T_DEMO = 20; // bits zero de uma share na demonstração (5 zeros em hexadecimal)
const LINHAS = 14;
const CORES = ['#b7791f', '#2f7d4f', '#3b6ea8', '#a8473b', '#7a5aa8', '#4f8f8f', '#c29a3a', '#8a8a8a'];

let e = null;          // último /api/estado
let fimMinuto = 0;     // relógio local do fim do minuto (s)
let desafioAtual = null;
let ultimoBlocoVisto = null;
let chainId = null;

const hhmm = (unix) => new Date(unix * 1000).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
const diaHora = (unix) => {
  const d = new Date(unix * 1000), hoje = new Date();
  const mesmoDia = d.toDateString() === hoje.toDateString();
  const amanha = new Date(hoje.getTime() + 86400000).toDateString() === d.toDateString();
  return (mesmoDia ? t('hoje', 'today') : amanha ? t('amanhã', 'tomorrow') : d.toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit' })) + t(' às ', ' at ') + hhmm(unix);
};
function falta(seg) {
  if (seg <= 0) return t('agora', 'now');
  const h = Math.floor(seg / 3600), m = Math.ceil((seg % 3600) / 60);
  if (h === 0) return `${m} min`;
  return m === 60 ? `${h + 1} h` : `${h} h ${m} min`;
}
const pct = (f) => (f * 100).toLocaleString(LOCALE, { maximumFractionDigits: f < 0.1 ? 1 : 0 }) + '%';

// ------------------------------------------------------------------ 1. desafio e relógio

async function atualizarEstado() {
  try {
    e = await estado(true);
  } catch {
    $('av-segundos').textContent = '…';
    return;
  }
  chainId = e.chainId;
  fimMinuto = Date.now() / 1000 + e.segundosRestantes;
  if (e.minuto < 0) {
    $('av-bloco').textContent = t('ainda não começou', 'not started yet');
    $('av-desafio').textContent = t(`A mineração começa ${diaHora(e.inicio)}.`, `Mining starts ${diaHora(e.inicio)}.`);
  } else {
    $('av-bloco').textContent = '#' + inteiro(e.blocos + 1);
    $('av-desafio').textContent = e.desafio || '—';
  }
  $('av-mineradores').textContent = inteiro(e.mineradoresAgora);
  $('av-taxa').textContent = e.hashrateAgora ? taxa(e.hashrateAgora) : '0';
  $('av-recompensa').textContent = formatarGrao(e.proximaRecompensa, 2);
  if (e.desafio && e.desafio !== desafioAtual) {
    desafioAtual = e.desafio;
    novoDesafio(e.desafio);
  }
  if (e.blocos !== ultimoBlocoVisto) {
    const primeiro = ultimoBlocoVisto === null;
    ultimoBlocoVisto = e.blocos;
    blocos(!primeiro).catch(() => {});
    registros().catch(() => {});
  }
}

function relogio() {
  const resto = Math.max(0, fimMinuto - Date.now() / 1000);
  $('av-segundos').textContent = e ? String(Math.ceil(resto)) : '—';
  $('av-anel').style.strokeDashoffset = String(326.73 * (resto / 60));
  if (e && resto <= 0.2 && !relogio.pedido) { // minuto virou: busca o desafio novo e o bloco que fechou
    relogio.pedido = true;
    setTimeout(() => { relogio.pedido = false; atualizarEstado(); }, 1500);
  }
}

// ------------------------------------------------------------------ 2. hashes (demonstração)

let hasher = null, nonce = 0, testados = 0, achadas = 0, pausado = false;
let ultimaLinha = 0, medida = { t: performance.now(), n: 0 };
const fluxo = $('av-fluxo');
const reduzir = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function novoDesafio(hex) {
  hasher = criarHasher(hexParaBytes(hex), new Uint8Array(20));
  nonce = Math.floor(Math.random() * 1e6);
  linha(null, t('novo desafio: ', 'new challenge: ') + hex.slice(0, 18) + '…', 'av-linha-desafio');
}

const hex8 = (x) => (x >>> 0).toString(16).padStart(8, '0');

function linha(n, texto, classe = '') {
  const li = el('div', { class: 'av-linha ' + classe });
  if (n !== null) {
    const zeros = texto.match(/^0*/)[0].length;
    li.append(el('span', { class: 'av-nonce' }, 'nonce ' + inteiro(n)), ' → ',
      el('span', { class: 'av-zeros' }, texto.slice(0, zeros)), texto.slice(zeros) + '…');
    if (classe.includes('av-share')) li.prepend(el('span', { class: 'av-selo' }, '✓ share'));
  } else {
    li.textContent = texto;
  }
  fluxo.prepend(li);
  while (fluxo.childElementCount > LINHAS) fluxo.lastElementChild.remove();
}

function trabalhar() {
  if (!pausado && hasher && !document.hidden) {
    const ate = performance.now() + 7;
    let n = 0;
    while (performance.now() < ate) {
      for (let i = 0; i < 200; i++) {
        const [h0, h1] = hasher.hash(nonce | 0, 0);
        const z = zerosIniciais(h0, h1);
        if (z >= T_DEMO) { achadas++; linha(nonce, hex8(h0) + hex8(h1), 'av-share'); }
        nonce = (nonce + 1) >>> 0;
      }
      n += 200;
    }
    testados += n; medida.n += n;
    const agora = performance.now();
    if (agora - ultimaLinha > (reduzir ? 900 : 90)) { // mostra só uma amostra: são milhares por segundo
      ultimaLinha = agora;
      const [h0, h1] = hasher.hash(nonce | 0, 0);
      linha(nonce, hex8(h0) + hex8(h1));
      nonce = (nonce + 1) >>> 0;
    }
    if (agora - medida.t > 1000) {
      $('av-veloc').textContent = taxa((medida.n * 1000) / (agora - medida.t));
      medida = { t: agora, n: 0 };
    }
    $('av-testados').textContent = inteiro(testados);
    $('av-achadas').textContent = inteiro(achadas);
  }
  requestAnimationFrame(trabalhar);
}

$('av-pausar').addEventListener('click', (ev) => {
  pausado = !pausado;
  ev.currentTarget.textContent = pausado ? t('Continuar', 'Resume') : t('Pausar', 'Pause');
  medida = { t: performance.now(), n: 0 };
  if (pausado) $('av-veloc').textContent = t('pausado', 'paused');
});

// ------------------------------------------------------------------ 3. bloco fechando e corrente

function pizza(trabalho, total) {
  const svg = $('av-pizza');
  svg.replaceChildren();
  const NS = 'http://www.w3.org/2000/svg';
  const fatias = trabalho.slice(0, CORES.length - 1);
  const resto = trabalho.slice(CORES.length - 1).reduce((s, t) => s + t.peso, 0);
  if (resto) fatias.push({ conta: null, peso: resto });
  let ang = -Math.PI / 2;
  fatias.forEach((t, i) => {
    const f = t.peso / total;
    const c = document.createElementNS(NS, f >= 0.9999 ? 'circle' : 'path');
    if (f >= 0.9999) { c.setAttribute('cx', 60); c.setAttribute('cy', 60); c.setAttribute('r', 54); }
    else {
      const a2 = ang + f * 2 * Math.PI;
      const p = (a) => `${60 + 54 * Math.cos(a)} ${60 + 54 * Math.sin(a)}`;
      c.setAttribute('d', `M60 60 L${p(ang)} A54 54 0 ${f > 0.5 ? 1 : 0} 1 ${p(a2)} Z`);
      ang = a2;
    }
    c.setAttribute('fill', CORES[i % CORES.length]);
    svg.append(c);
  });
  const furo = document.createElementNS(NS, 'circle');
  furo.setAttribute('cx', 60); furo.setAttribute('cy', 60); furo.setAttribute('r', 30); furo.setAttribute('class', 'av-pizza-furo');
  svg.append(furo);
  return fatias;
}

async function blocos(animar) {
  const ap = await carregarApelidos();
  const lista = await pedir('/api/blocos');
  if (!lista.length) {
    $('av-ultimo').textContent = t('nenhum ainda', 'none yet');
    return;
  }
  const ult = lista[0];
  const det = await pedir('/api/bloco/' + ult.numero);
  const trab = [...det.trabalho].sort((a, b) => b.peso - a.peso);
  $('av-ultimo').textContent = '#' + inteiro(ult.numero);
  $('av-ultimo-info').textContent = t(`fechou ${hhmm(ult.fechado_em)} · ${formatarGrao(ult.recompensa, 2)} GRAO · ${inteiro(ult.mineradores)} minerador${ult.mineradores === 1 ? '' : 'es'}`, `closed ${hhmm(ult.fechado_em)} · ${formatarGrao(ult.recompensa, 2)} GRAO · ${inteiro(ult.mineradores)} miner${ult.mineradores === 1 ? '' : 's'}`);
  const msg = lista.find((b) => b.mensagem && !b.mensagem.oculta)?.mensagem;
  $('av-mensagem').replaceChildren(...(msg ? [el('div', { class: 'rotulo' }, t(`💬 Última mensagem gravada (bloco #${inteiro(msg.bloco)})`, `💬 Latest message written (block #${inteiro(msg.bloco)})`)), el('blockquote', { class: 'g-citacao' }, msg.texto)] : [el('div', { class: 'rotulo' }, t('💬 Ninguém gravou mensagem nos últimos blocos. ', '💬 Nobody wrote a message in the latest blocks. '), el('a', { href: link('/mensagem') }, t('Grave a sua', 'Write yours')))]));
  const fatias = pizza(trab, ult.peso_total);
  $('av-legenda').replaceChildren(...fatias.map((w, i) => el('li', {},
    el('span', { class: 'av-cor', style: `background:${CORES[i % CORES.length]}` }),
    w.conta ? nomeOuEndereco(w.conta, ap) : t('outros', 'others'),
    ` ${pct(w.peso / ult.peso_total)}`,
    w.ganho ? el('span', { class: 'rotulo' }, ` · ${formatarGrao(w.ganho, 2)} GRAO`) : '')));

  const caixas = lista.slice(0, 7).reverse().map((b, i, arr) => {
    const novo = animar && i === arr.length - 1;
    const caixa = el('a', { class: 'av-elo' + (novo ? ' av-novo' : ''), href: link('/blocos?bloco=' + b.numero), title: t('Ver o bloco #', 'View block #') + b.numero },
      el('strong', {}, '#' + inteiro(b.numero) + (b.mensagem && !b.mensagem.oculta ? ' 💬' : '')),
      el('span', { class: 'mono' }, b.hash ? b.hash.slice(0, 8) + '…' : '—'),
      el('span', { class: 'rotulo' }, `${inteiro(b.mineradores)} ${t('min.', 'miners')} · ${hhmm(b.fechado_em)}`));
    return i < arr.length - 1 ? [caixa, el('span', { class: 'av-corrente-seta', 'aria-hidden': 'true' }, '→')] : [caixa];
  }).flat();
  $('av-corrente').replaceChildren(...caixas);
  $('av-corrente').scrollLeft = $('av-corrente').scrollWidth;
  if (animar) {
    const p = $('av-pizza');
    p.classList.remove('av-pulsa'); void p.getBoundingClientRect(); p.classList.add('av-pulsa');
  }
}

// ------------------------------------------------------------------ 4. registros até o saque

async function registros() {
  const eps = (await pedir('/api/epocas')).sort((a, b) => b.numero - a.numero);
  const agora = Date.now() / 1000;
  const registrados = eps.length ? Math.max(...eps.map((x) => x.blocos)) : 0;
  const esperando = Math.max(0, (e?.blocos || 0) - registrados);
  $('av-espera-blocos').textContent = inteiro(esperando);
  if (!eps.length) {
    $('av-espera-quando').textContent = t('O primeiro registro sai logo depois do primeiro bloco.', 'The first registration comes right after the first block.');
  } else {
    const prox = Math.max(...eps.map((x) => x.criada_em)) + (e?.registroACadaMin || 720) * 60;
    $('av-espera-quando').textContent = esperando
      ? t(`entram no próximo registro, por volta de ${diaHora(prox)}`, `go into the next registration, around ${diaHora(prox)}`)
      : t(`o próximo registro sai por volta de ${diaHora(prox)}`, `the next registration comes around ${diaHora(prox)}`);
  }
  const itens = eps.slice(0, 6).map((r) => {
    const total = r.valida_em - r.criada_em;
    const frac = Math.min(1, Math.max(0, (agora - r.criada_em) / total));
    const valeu = r.valeu === 1 || r.valeu === true || agora >= r.valida_em;
    const url = exploradorTx(chainId, r.tx);
    return el('div', { class: 'av-registro' + (valeu ? ' av-ok' : '') },
      el('div', { class: 'av-registro-topo' },
        el('strong', {}, t('Registro #', 'Registration #') + r.numero),
        el('span', { class: 'rotulo' }, t(`blocos até #${inteiro(r.blocos)} · ${formatarGrao(r.distribuido, 2)} GRAO no total`, `blocks up to #${inteiro(r.blocos)} · ${formatarGrao(r.distribuido, 2)} GRAO in total`)),
        url ? el('a', { href: url, rel: 'noopener', class: 'rotulo' }, t('ver no contrato', 'view in contract')) : ''),
      el('div', { class: 'av-barra', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(frac * 100)) },
        el('div', { class: 'av-barra-cheia', style: `width:${(frac * 100).toFixed(1)}%` })),
      el('div', { class: 'rotulo' }, valeu
        ? t(`✓ disponível para saque desde ${diaHora(r.valida_em)}`, `✓ available to withdraw since ${diaHora(r.valida_em)}`)
        : t(`registrado ${diaHora(r.criada_em)} · libera ${diaHora(r.valida_em)} (faltam ${falta(r.valida_em - agora)})`, `registered ${diaHora(r.criada_em)} · unlocks ${diaHora(r.valida_em)} (${falta(r.valida_em - agora)} left)`)));
  });
  $('av-registros').replaceChildren(...itens);
}

// ------------------------------------------------------------------ começo

atualizarEstado();
setInterval(atualizarEstado, 5000);
setInterval(relogio, 250);
setInterval(() => registros().catch(() => {}), 60_000);
requestAnimationFrame(trabalhar);
