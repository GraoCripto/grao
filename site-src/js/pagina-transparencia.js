import { $, pedir, estado, formatarGrao, inteiro, taxa, hora, el, exploradorTx, curto, ehEndereco, t, LOCALE, link, carregarApelidos, nomeOuEndereco } from './util.js';
import { haQuanto, MEDALHAS, medalhas } from './ranking-comum.js';

let criador = null;

async function atualizar() {
  const e = await estado(true);
  criador = e.criador;
  $('t-blocos').textContent = inteiro(e.blocos);
  $('t-24h').textContent = inteiro(e.mineradores24h);
  $('t-taxa').textContent = taxa(e.hashrateAgora);
  $('t-criador').textContent = e.criador || t('não informado', 'not given');
  $('t-agora').textContent = e.mineradoresAgora ? t(`${inteiro(e.mineradoresAgora)} minerando agora`, `${inteiro(e.mineradoresAgora)} mining now`) : t('ninguém minerando agora', 'nobody mining right now');
  const dataHora = (t) => new Date(t * 1000).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  if (e.epoca) {
    $('t-epoca').textContent = '#' + e.epoca.numero;
    const url = exploradorTx(e.chainId, e.epoca.tx);
    $('t-epoca-info').replaceChildren(
      el('div', {}, `${inteiro(e.epoca.blocos)} ${e.epoca.blocos === 1 ? t('bloco', 'block') : t('blocos', 'blocks')} · ${formatarGrao(e.epoca.distribuido, 0)} GRAO`),
      el('div', { class: 'suave' }, t('valendo desde ', 'valid since ') + dataHora(e.epoca.validaEm), ...(url ? [' · ', el('a', { href: url, rel: 'noopener' }, t('ver transação', 'view transaction'))] : [])),
    );
  } else {
    $('t-epoca').textContent = t('nenhum', 'none');
    $('t-epoca-info').replaceChildren(el('div', { class: 'suave' }, t('Ainda não há registro valendo.', 'No registration is valid yet.')));
  }
  // a fila: registros propostos que ainda esperam os 500 blocos de confirmação
  const fila = e.propostas || (e.proposta ? [e.proposta] : []);
  const agora = Date.now() / 1000;
  $('t-fila').replaceChildren(...(fila.length ? fila.map((p) => {
    const total = Math.max(1, p.validaEm - (p.criadaEm || p.validaEm - 30000));
    const feito = Math.min(1, Math.max(0, (agora - (p.validaEm - total)) / total));
    const falta = Math.max(0, p.validaEm - agora);
    const urlP = exploradorTx(e.chainId, p.tx);
    return el('div', { class: 't-prop' },
      el('div', { class: 't-prop-topo' }, el('strong', {}, '#' + p.numero), ` ${inteiro(p.blocos)} ${t('blocos', 'blocks')} · ${formatarGrao(p.distribuido, 0)} GRAO`),
      el('div', { class: 'av-barra', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(feito * 100)), 'aria-label': t(`Espera do registro ${p.numero}`, `Waiting period of registration ${p.numero}`) },
        el('div', { class: 'av-barra-cheia', style: `width:${(feito * 100).toFixed(1)}%` })),
      el('div', { class: 'suave' }, t('vale em ', 'valid at ') + dataHora(p.validaEm), falta > 0 ? t(` (faltam ${Math.floor(falta / 3600)} h ${Math.floor((falta % 3600) / 60)} min)`, ` (${Math.floor(falta / 3600)} h ${Math.floor((falta % 3600) / 60)} min left)`) : '',
        ...(urlP ? [' · ', el('a', { href: urlP, rel: 'noopener' }, t('ver proposta', 'view proposal'))] : []), ' · ', el('a', { href: link('/conferir') }, t('conferir', 'verify'))),
    );
  }) : [el('p', { class: 't-reg-info suave' }, t('Nenhum registro esperando agora.', 'No registration waiting right now.'))]));

  const blocos = await pedir('/api/blocos?limite=20');
  $('t-blocos-lista').replaceChildren(...blocos.map((b) => el('tr', {},
    el('td', {}, '#' + inteiro(b.numero)),
    el('td', {}, hora(e.inicio + (b.minuto + 1) * 60)),
    el('td', { class: 'dir' }, formatarGrao(b.recompensa, 2) + ' GRAO'),
    el('td', { class: 'dir' }, inteiro(b.mineradores)),
    el('td', { class: 'dir' }, el('button', { class: 'botao secundario', style: 'padding:4px 10px', onclick: () => detalhe(b) }, t('quem minerou', 'who mined'))),
  )));
  if (!blocos.length) $('t-blocos-lista').replaceChildren(el('tr', {}, el('td', { colspan: '5', class: 'suave' }, t('Nenhum bloco ainda.', 'No blocks yet.'))));

  const n = await pedir('/api/numeros').catch(() => null);
  let totalDividido = 0n;
  if (n) {
    totalDividido = BigInt(n.mineradoPelosBlocos) + BigInt(n.recicladoDistribuido || '0');
    $('n-minerado').textContent = formatarGrao(n.mineradoPelosBlocos, 0);
    $('n-queimado').textContent = formatarGrao(n.queimadoEmPagamentos, 2);
    $('n-recompensa').textContent = formatarGrao(n.recompensaAtual, 2);
    $('n-proximas').replaceChildren(...n.proximas.map((p) => el('li', {}, el('span', {}, `${t('bloco', 'block')} ${inteiro(p.bloco)}`, el('small', { class: 'suave t-quando' }, quando(p))), el('strong', {}, formatarGrao(p.recompensa, 2)))));
    $('n-hashrate').textContent = taxa(n.hashrateUltimaHora);
    $('n-hashrate-info').textContent = t(`${inteiro(n.blocosUltimaHora)} de 60 blocos · ${inteiro(n.mineradoresAgora)} minerando agora`, `${inteiro(n.blocosUltimaHora)} of 60 blocks · ${inteiro(n.mineradoresAgora)} mining now`);
    const base = BigInt(n.mineradoPelosBlocos);
    const barra = (id, v) => { const pct = base > 0n ? Number((BigInt(v) * 10000n) / base) / 100 : 0; $(id).style.width = Math.min(100, pct) + '%'; return pct; };
    barra('n-barra-minerado', n.mineradoPelosBlocos);
    if (n.rede) {
      $('n-registrado').textContent = formatarGrao(n.rede.registradoSacavel, 0);
      const pctTxt = (pct) => pct.toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + t('% do minerado', '% of mined');
      const blocosReg = Number(n.rede.blocosRegistrados);
      $('n-registrado-info').textContent = `${pctTxt(barra('n-barra-registrado', n.rede.registradoSacavel))} · ${inteiro(blocosReg)} ${blocosReg === 1 ? t('bloco', 'block') : t('blocos', 'blocks')}`;
      $('n-sacado').textContent = formatarGrao(n.rede.sacado, 0);
      $('n-sacado-info').textContent = `${pctTxt(barra('n-barra-sacado', n.rede.sacado))} · ${t('falta sacar', 'not withdrawn yet:')} ${formatarGrao(n.rede.aindaNaoSacado, 0)}`;
      barra('n-barra-circulacao', n.rede.emCirculacao);
      $('n-circulacao').textContent = formatarGrao(n.rede.emCirculacao, 0);
      $('n-reciclado').textContent = formatarGrao(n.rede.reciclado, 2);
      $('n-caixa').textContent = formatarGrao(n.rede.caixa, 2);
      if (BigInt(n.rede.recebidoPorTransferenciaDireta) > 0n) {
        $('n-caixa-info').textContent = t(`A caixa inclui ${formatarGrao(n.rede.recebidoPorTransferenciaDireta, 2)} GRAO mandados direto ao contrato (fora de pagar): ficam parados e, na prática, nunca serão emitidos`, `The balance includes ${formatarGrao(n.rede.recebidoPorTransferenciaDireta, 2)} GRAO sent straight to the contract (outside pay): they stay locked and, in practice, will never be issued`);
      }
    }
  }

  const registros = await pedir('/api/epocas?limite=50');
  $('t-registros').replaceChildren(...registros.map((r) => {
    const url = exploradorTx(e.chainId, r.tx);
    return el('tr', {},
      el('td', {}, '#' + r.numero),
      el('td', {}, new Date(r.criada_em * 1000).toLocaleString(LOCALE)),
      el('td', { class: 'dir' }, inteiro(r.blocos)),
      el('td', { class: 'dir' }, formatarGrao(r.distribuido, 0)),
      el('td', { class: 'mono', title: r.raiz }, curto(r.raiz)),
      el('td', {}, el('a', { href: `/api/registros/${r.numero}.json` }, 'json')),
      el('td', {}, url ? el('a', { href: url, rel: 'noopener' }, curto(r.tx)) : curto(r.tx)),
    );
  }));
  if (!registros.length) $('t-registros').replaceChildren(el('tr', {}, el('td', { colspan: '7', class: 'suave' }, t('Nenhum registro ainda.', 'No registrations yet.'))));

  const [ranking, ap] = await Promise.all([pedir('/api/ranking'), carregarApelidos()]);
  const situacao = (r) => {
    if (r.online) return el('span', { class: 'g-online', title: t(`minerando agora (bloco #${inteiro(r.ultimoBloco)})`, `mining now (block #${inteiro(r.ultimoBloco)})`) }, t('● online', '● online'));
    const quando = r.ultimaVez ? new Date(r.ultimaVez * 1000).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    return el('span', { class: 'g-parado', title: t(`último bloco: #${inteiro(r.ultimoBloco)}${quando ? ' · ' + quando : ''}`, `last block: #${inteiro(r.ultimoBloco)}${quando ? ' · ' + quando : ''}`) },
      r.ultimaVez ? t('parou há ', 'stopped ') + haQuanto(r.ultimaVez) + t('', ' ago') : t('parou', 'stopped'),
      el('span', { class: 'g-parado-bloco' }, t(` · bloco #${inteiro(r.ultimoBloco)}`, ` · block #${inteiro(r.ultimoBloco)}`)));
  };
  $('t-ranking').replaceChildren(...ranking.map((r, i) => el('tr', {},
    el('td', {}, String(i + 1)),
    el('td', {}, nomeOuEndereco(r.conta, ap), r.conta === criador ? el('strong', {}, t(' · criador', ' · creator')) : ''),
    el('td', {}, situacao(r)),
    el('td', {}, el('span', { class: 'medalhas' }, ...medalhas(r).map((m) => el('span', { class: 'medalha', title: m.dica }, m.icone + ' ' + m.nome)))),
    el('td', { class: 'dir' }, inteiro(r.blocos)),
    el('td', { class: 'dir' }, formatarGrao(r.total, 2) + ' GRAO'),
    el('td', { class: 'dir' }, totalDividido > 0n ? (Number((BigInt(r.total) * 1000000n) / totalDividido) / 10000).toLocaleString(LOCALE, { maximumFractionDigits: 2 }) + '%' : '—'),
  )));
  if (!ranking.length) $('t-ranking').replaceChildren(el('tr', {}, el('td', { colspan: '7', class: 'suave' }, t('Ninguém minerou ainda.', 'Nobody has mined yet.'))));

  historia().catch(() => {});
}

async function detalhe(b) {
  const d = await pedir(`/api/bloco/${b.numero}`);
  const box = $('t-detalhe');
  box.classList.remove('oculto');
  box.replaceChildren(
    el('h3', {}, t(`Bloco #${inteiro(b.numero)}: ${formatarGrao(b.recompensa, 4)} GRAO divididos entre ${b.mineradores}`, `Block #${inteiro(b.numero)}: ${formatarGrao(b.recompensa, 4)} GRAO split among ${b.mineradores}`)),
    el('div', { class: 'tabela-rola' }, el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, t('Endereço', 'Address')), el('th', { class: 'dir' }, t('Esforço', 'Effort')), el('th', { class: 'dir' }, t('Ganhou', 'Earned')))),
      el('tbody', {}, ...d.trabalho.map((w) => el('tr', {},
        el('td', { class: 'mono' }, w.conta, w.conta === criador ? el('strong', {}, t(' · criador', ' · creator')) : ''),
        el('td', { class: 'dir' }, (100 * w.peso / b.peso_total).toLocaleString(LOCALE, { maximumFractionDigits: 2 }) + '%'),
        el('td', { class: 'dir' }, formatarGrao(w.ganho, 4)),
      ))),
    )),
  );
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

atualizar().catch(() => {});
setInterval(() => atualizar().catch(() => {}), 20000);

$('t-prova-ver').onclick = async () => {
  const a = $('t-prova-end').value.trim();
  if (!ehEndereco(a)) { $('t-prova').textContent = t('Endereço inválido.', 'Invalid address.'); return; }
  try {
    const p = await pedir(`/api/prova/${a.toLowerCase()}`);
    $('t-prova').textContent = p.prova
      ? t(`registro #${p.epoca}\nraiz ${p.raiz}\nsaldo registrado ${formatarGrao(p.total, 4)} GRAO (${p.total})\nprova:\n${p.prova.join('\n')}`,
        `registration #${p.epoca}\nroot ${p.raiz}\nregistered balance ${formatarGrao(p.total, 4)} GRAO (${p.total})\nproof:\n${p.prova.join('\n')}`)
      : t(`Este endereço não está no registro #${p.epoca}.`, `This address is not in registration #${p.epoca}.`);
  } catch (e) { $('t-prova').textContent = e.message; }
};

const quando = (p) => t(p.quando, p.quando.startsWith('daqui') ? 'in 1,440 blocks (one day of mining every minute)' : 'at the end of the current halving period');

$('h-legenda').replaceChildren(...MEDALHAS.filter((m, i, a) => a.findIndex((x) => x.icone === m.icone) === i || !m.grupo)
  .map((m) => el('li', {}, `${m.icone} ${m.grupo === 'b' ? t('100, 1.000 e 10.000 blocos', '100, 1,000 and 10,000 blocks') : m.grupo === 'd' ? t('minerou em 7 e 30 dias diferentes', 'mined on 7 and 30 different days') : m.nome + ': ' + m.dica.toLowerCase()}`)));

// ---------- história: gráfico por dia e marcos ----------
const MARCOS = {
  1: [t('Primeiro bloco', 'First block'), '🌱'],
  1440: [t('Um dia de blocos', 'One day of blocks'), '☀️'],
  10080: [t('Uma semana de blocos', 'One week of blocks'), '📅'],
  100000: [t('100 mil blocos', '100,000 blocks'), '💯'],
  525600: [t('Um ano de blocos', 'One year of blocks'), '🎉'],
  1051200: [t('Primeira meia-vida: a recompensa cai pela metade', 'First halving: the reward drops by half'), '½'],
};
let hist = null;
let medida = 'blocos';
const FUSO = 'America/Sao_Paulo';
const diaCurto = (unix) => new Date(unix * 1000).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', timeZone: FUSO });
const valorTxt = (d, m) => (m === 'hashrate' ? taxa(d.hashrate) : inteiro(d[m]));

async function historia() {
  hist = await pedir('/api/historico');
  desenhar();
  const melhor = (m) => hist.dias.reduce((a, d) => (d[m] > a[m] ? d : a), hist.dias[0]);
  if (hist.dias.length) {
    const linha = (rotulo, d, m) => el('li', {}, el('span', {}, rotulo, el('small', { class: 'suave t-quando' }, diaCurto(d.inicio))), el('strong', {}, valorTxt(d, m)));
    $('h-recordes').replaceChildren(
      el('li', {}, el('span', {}, t('Dias com mineração', 'Days with mining')), el('strong', {}, inteiro(hist.dias.length))),
      linha(t('Recorde de blocos num dia', 'Most blocks in a day'), melhor('blocos'), 'blocos'),
      linha(t('Recorde de mineradores num dia', 'Most miners in a day'), melhor('mineradores'), 'mineradores'),
      linha(t('Dia mais rápido', 'Fastest day'), melhor('hashrate'), 'hashrate'),
    );
  }
  const agora = hist.blocos;
  $('h-marcos').replaceChildren(...hist.marcos.map((m) => {
    const [nome, icone] = MARCOS[m.bloco] || [`${t('Bloco', 'Block')} ${inteiro(m.bloco)}`, '•'];
    const falta = m.bloco - agora;
    const pct = Math.min(100, (100 * agora) / m.bloco);
    return el('li', { class: 'h-marco' + (m.atingido ? ' feito' : '') },
      el('span', { class: 'h-marco-icone', 'aria-hidden': 'true' }, m.atingido ? '✓' : icone),
      el('span', { class: 'h-marco-nome' }, nome, el('span', { class: 'suave', style: 'font-weight:400' }, ` · ${t('bloco', 'block')} ${inteiro(m.bloco)}`)),
      m.atingido
        ? el('span', { class: 'rotulo' }, m.em ? t('atingido em ', 'reached on ') + new Date(m.em * 1000).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: FUSO }) : t('atingido', 'reached'))
        : el('span', { class: 'rotulo' }, t(`faltam ${inteiro(falta)} blocos`, `${inteiro(falta)} blocks to go`) + (falta >= 1440 ? t(` (uns ${inteiro(Math.ceil(falta / 1440))} dias se todo minuto for minerado)`, ` (about ${inteiro(Math.ceil(falta / 1440))} days if every minute is mined)`) : '')),
      m.atingido ? '' : el('div', { class: 'av-barra', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.floor(pct)), 'aria-label': nome }, el('div', { class: 'av-barra-cheia', style: `width:${pct < 0.5 && agora > 0 ? 0.5 : pct}%` })),
    );
  }));
}

const NS = 'http://www.w3.org/2000/svg';
function svg(tag, props = {}, texto) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
  if (texto != null) e.textContent = texto;
  return e;
}

function desenhar() {
  if (!hist) return;
  const dias = hist.dias.slice(-30);
  const caixa = $('h-grafico');
  if (!dias.length) { caixa.replaceChildren(el('p', { class: 'suave' }, t('Nenhum bloco ainda.', 'No blocks yet.'))); return; }
  const L = Math.max(280, Math.round(caixa.clientWidth) || 600), A = 200, topo = 22, base = 30, esq = 6, dir = 6;
  const max = Math.max(1, ...dias.map((d) => d[medida]));
  const larg = (L - esq - dir) / Math.max(dias.length, 7);
  const g = svg('svg', { viewBox: `0 0 ${L} ${A}`, role: 'img', 'aria-label': t('Gráfico por dia', 'Chart by day') });
  g.append(svg('line', { class: 'h-eixo', x1: esq, x2: L - dir, y1: A - base + 0.5, y2: A - base + 0.5 }));
  const cada = Math.ceil(dias.length / Math.max(3, Math.floor(L / 75)));
  dias.forEach((d, i) => {
    const h = ((A - topo - base) * d[medida]) / max;
    const x = esq + i * larg + larg * 0.15, w = larg * 0.7, y = A - base - h;
    const r = svg('rect', { class: 'h-barra', x, y, width: w, height: Math.max(h, d[medida] ? 1 : 0), rx: Math.min(4, w / 4) });
    r.append(svg('title', {}, `${diaCurto(d.inicio)}: ${valorTxt(d, medida)}`));
    g.append(r);
    if (dias.length <= Math.floor(L / 45)) g.append(svg('text', { class: 'h-valor', x: x + w / 2, y: y - 6, 'text-anchor': 'middle' }, valorTxt(d, medida)));
    if (i % cada === 0 || i === dias.length - 1) g.append(svg('text', { x: x + w / 2, y: A - base + 18, 'text-anchor': 'middle' }, diaCurto(d.inicio)));
  });
  caixa.replaceChildren(g);
  const total = hist.dias.length;
  $('h-graf-nota').textContent = {
    blocos: t('Blocos fechados em cada dia (no máximo 1.440, um por minuto).', 'Blocks closed each day (at most 1,440, one per minute).'),
    mineradores: t('Endereços diferentes que mineraram em cada dia.', 'Different addresses that mined each day.'),
    hashrate: t('Velocidade média da rede nos minutos com bloco, em hashes por segundo.', 'Average network speed in the minutes with a block, in hashes per second.'),
  }[medida] + (total > 30 ? t(` Mostrando os últimos 30 de ${inteiro(total)} dias.`, ` Showing the last 30 of ${inteiro(total)} days.`) : '') + t(' Dias contados à meia-noite de Brasília.', ' Days start at midnight Brasília time (UTC−3).');
}

for (const b of document.querySelectorAll('.h-seg button')) {
  b.addEventListener('click', () => {
    medida = b.dataset.medida;
    for (const o of document.querySelectorAll('.h-seg button')) o.setAttribute('aria-pressed', String(o === b));
    desenhar();
  });
}

let larguraAntes = 0;
window.addEventListener('resize', () => {
  const w = $('h-grafico').clientWidth;
  if (Math.abs(w - larguraAntes) > 20) { larguraAntes = w; desenhar(); }
});
