// Explorador de blocos: lista paginada (mais novos primeiro) e detalhe de um bloco.
// Estado na URL para links compartilháveis: /blocos?antes=120 e /blocos?bloco=57
import { $, pedir, estado, formatarGrao, inteiro, taxa, el, curto, exploradorTx, RPC_PUBLICA, t, LOCALE, link , carregarApelidos, nomeOuEndereco } from './util.js';
import { keccak256, toBytes } from 'viem';
import { MAXIMO } from '../../comum/curva.js';
import { hashDoBloco } from '../../comum/hashbloco.js';
import { compromissoDasShares, pesoDoTrabalho } from '../../comum/trabalho.js';

const POR_PAGINA = 50;
let antes = null; // null = página mais nova
let total = 0;
let criador = null;
let chainId = null;

const dataCurta = (unix) => new Date(unix * 1000).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '');
const dataHora = (unix) => new Date(unix * 1000).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
function hashes(h) {
  if (h >= 1e12) return (h / 1e12).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + t(' tri', ' T');
  if (h >= 1e9) return (h / 1e9).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + t(' bi', ' G');
  if (h >= 1e6) return (h / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + t(' mi', ' M');
  return Math.round(h / 1e3).toLocaleString(LOCALE) + t(' mil', ' k');
}
const pct = (f) => (f * 100).toLocaleString(LOCALE, { maximumFractionDigits: f < 0.1 ? 1 : 0 }) + '%';
const marcaCriador = (c) => (c && c === criador ? el('span', { class: 'pilula-criador' }, t('criador', 'creator')) : '');

function celulaRegistro(b) {
  if (!b.epoca) return el('span', { class: 'selo-situacao' }, t('aguardando', 'waiting'));
  const url = exploradorTx(chainId, b.epoca.tx);
  const vale = b.epoca.valeu !== false;
  const dica = vale ? t('Registro valendo: o GRAO deste bloco já pode ser sacado', 'Registration valid: the GRAO of this block can be withdrawn')
    : t(`Esperando os 500 blocos: vale em ${dataHora(b.epoca.validaEm)}`, `Waiting for the 500 blocks: valid at ${dataHora(b.epoca.validaEm)}`);
  const selo = el('span', { class: 'selo-situacao' + (vale ? ' ok' : ''), title: dica }, (vale ? '✓ ' : '⏳ ') + t('registro #', 'reg. #') + b.epoca.numero);
  return url ? el('a', { href: url, rel: 'noopener', onclick: (ev) => ev.stopPropagation() }, selo) : selo;
}

async function topo() {
  const e = await estado(true);
  $('b-altura').textContent = '#' + inteiro(e.blocos);
  $('b-recompensa').textContent = formatarGrao(e.proximaRecompensa, 2);
  $('b-agora').textContent = inteiro(e.mineradoresAgora);
  $('b-taxa').textContent = e.hashrateAgora ? taxa(e.hashrateAgora) : '';
  $('b-emitido').textContent = formatarGrao(e.emitidoPelaCurva, 0);
  const frac = Number((BigInt(e.emitidoPelaCurva) * 1_000_000n) / MAXIMO) / 1e4;
  $('b-emitido-pct').textContent = `${frac.toLocaleString(LOCALE, { maximumFractionDigits: 4 })}% ${t('dos 10 bilhões', 'of 10 billion')}`;
}

async function lista() {
  const q = new URLSearchParams({ limite: POR_PAGINA });
  if (antes) q.set('antes', antes);
  const [r, ap] = await Promise.all([pedir('/api/explorador?' + q), carregarApelidos()]);
  total = r.total; criador = r.criador; chainId = r.chainId;
  const tb = $('b-lista');
  if (!r.blocos.length) {
    tb.replaceChildren(el('tr', {}, el('td', { colspan: '8', class: 'suave' }, total ? t('Não há blocos nesta faixa.', 'No blocks in this range.') : t('Nenhum bloco ainda. O primeiro sai no primeiro minuto em que alguém minerar.', 'No blocks yet. The first one comes out in the first minute someone mines.'))));
  } else {
    tb.replaceChildren(...r.blocos.map((b) => el('tr', { onclick: () => abrir(b.numero), id: 'linha-' + b.numero },
      el('td', {}, el('a', { href: link(`/blocos?bloco=${b.numero}`), onclick: (ev) => { ev.preventDefault(); abrir(b.numero); } }, '#' + inteiro(b.numero)), b.mensagem && !b.mensagem.oculta ? el('span', { title: b.mensagem.texto, 'aria-label': t('tem mensagem', 'has a message') }, ' 💬') : ''),
      el('td', { title: dataHora(b.hora) }, dataCurta(b.hora)),
      el('td', { class: 'mono so-largo', title: b.hash || '' }, b.hash ? b.hash.slice(0, 10) + '…' + b.hash.slice(-6) : '—'),
      el('td', { class: 'dir' }, formatarGrao(b.recompensa, 2)),
      el('td', { class: 'dir so-largo' }, inteiro(b.mineradores)),
      el('td', { class: 'dir so-largo' }, hashes(b.hashes)),
      el('td', { class: 'so-largo' }, b.maior ? el('span', {}, nomeOuEndereco(b.maior.conta, ap), ' ', pct(b.maior.parte), marcaCriador(b.maior.conta)) : '—'),
      el('td', {}, celulaRegistro(b)),
    )));
  }
  const primeiro = r.blocos[0]?.numero, ultimo = r.blocos[r.blocos.length - 1]?.numero;
  $('b-pagina').textContent = r.blocos.length ? t(`blocos ${inteiro(ultimo)} a ${inteiro(primeiro)} de ${inteiro(total)}`, `blocks ${inteiro(ultimo)} to ${inteiro(primeiro)} of ${inteiro(total)}`) : '';
  $('b-novos').disabled = !antes || primeiro >= total;
  $('b-antigos').disabled = !ultimo || ultimo <= 1;
  $('b-antigos').onclick = () => { antes = ultimo; navegar(); };
  $('b-novos').onclick = () => { antes = primeiro + POR_PAGINA + 1 > total ? null : primeiro + POR_PAGINA + 1; navegar(); };
}

function navegar() {
  const q = new URLSearchParams();
  if (antes) q.set('antes', antes);
  history.replaceState(null, '', link('/blocos') + (q.toString() ? '?' + q : ''));
  lista().catch(() => {});
  window.scrollTo({ top: $('b-busca').offsetTop - 80, behavior: 'smooth' });
}

async function abrir(n) {
  const ap = await carregarApelidos();
  const caixa = $('b-detalhe');
  const r = await pedir(`/api/bloco/${n}`).catch(() => null);
  if (!r || !r.info) {
    caixa.classList.remove('oculto');
    caixa.replaceChildren(el('p', {}, t(`O bloco #${inteiro(n)} não existe (ainda). O último bloco é o #${inteiro(total)}.`, `Block #${inteiro(n)} does not exist (yet). The latest block is #${inteiro(total)}.`)));
    return;
  }
  const b = r.info;
  history.replaceState(null, '', link(`/blocos?bloco=${n}`));
  for (const l of document.querySelectorAll('.tabela-explorador tr.atual')) l.classList.remove('atual');
  document.getElementById('linha-' + n)?.classList.add('atual');
  const urlReg = b.epoca && exploradorTx(chainId, b.epoca.tx);
  caixa.classList.remove('oculto');
  caixa.replaceChildren(
    el('div', { style: 'display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center' },
      el('h2', { style: 'margin:0' }, t('Bloco #', 'Block #') + inteiro(b.numero)),
      el('span', {},
        b.numero > 1 ? el('button', { class: 'botao secundario', style: 'padding:6px 12px', onclick: () => abrir(b.numero - 1) }, t('← anterior', '← previous')) : '',
        ' ',
        b.numero < total ? el('button', { class: 'botao secundario', style: 'padding:6px 12px', onclick: () => abrir(b.numero + 1) }, t('próximo →', 'next →')) : '')),
    b.mensagem ? el('div', { class: 'g-bloco-msg' },
      el('div', { class: 'rotulo' }, t('💬 Mensagem gravada neste bloco', '💬 Message written in this block')),
      b.mensagem.oculta ? el('p', { class: 'g-oculta suave' }, b.mensagem.emRevisao ? t('Esperando aprovação do moderador.', 'Waiting for the moderator\'s approval.') : t('Escondida pelo moderador.', 'Hidden by the moderator.')) : el('blockquote', { class: 'g-citacao' }, b.mensagem.texto),
      el('div', { class: 'rotulo' }, t(`queimou ${formatarGrao(b.mensagem.queimado, 0)} GRAO · `, `burned ${formatarGrao(b.mensagem.queimado, 0)} GRAO · `), nomeOuEndereco(b.mensagem.pagador, ap), ...(exploradorTx(chainId, b.mensagem.tx) ? [' · ', el('a', { href: exploradorTx(chainId, b.mensagem.tx), rel: 'noopener' }, t('ver na blockchain', 'view on chain'))] : []))) : '',
    el('div', { class: 'detalhe-grade' },
      ...[
        [t('Data e hora', 'Date and time'), dataHora(b.hora)],
        [t('Recompensa', 'Reward'), formatarGrao(b.recompensa, 6) + ' GRAO'],
        [t('Mineradores', 'Miners'), inteiro(b.mineradores)],
        [t('Trabalho total', 'Total work'), hashes(b.hashes) + t(' de hashes', ' hashes')],
        [t('Registro no contrato', 'Registration in the contract'), b.epoca ? t(`registro #${b.epoca.numero} · proposto em ${dataHora(b.epoca.em)} · ${b.epoca.valeu === false ? 'vale' : 'valeu'} a partir de ${dataHora(b.epoca.validaEm)}`, `registration #${b.epoca.numero} · proposed on ${dataHora(b.epoca.em)} · ${b.epoca.valeu === false ? 'valid' : 'valid'} from ${dataHora(b.epoca.validaEm)}`) : t('aguardando o próximo registro', 'waiting for the next registration')],
      ].map(([k, v]) => el('div', {}, el('div', { class: 'rotulo' }, k), el('div', {}, v))),
    ),
    el('div', { class: 'rotulo' }, t('Hash do bloco', 'Block hash')),
    el('p', { class: 'mono' }, b.hash || '—'),
    el('div', { class: 'rotulo' }, t('Hash do bloco anterior', 'Previous block hash')),
    el('p', { class: 'mono' }, b.numero > 1
      ? el('a', { href: link(`/blocos?bloco=${b.numero - 1}`), onclick: (ev) => { ev.preventDefault(); abrir(b.numero - 1); } }, b.anterior || '—')
      : (b.anterior + t(' (o primeiro bloco não tem anterior)', ' (the first block has no previous one)'))),
    el('div', { class: 'rotulo' }, t('Desafio do minuto', 'Challenge of the minute')),
    el('p', { class: 'mono' }, b.desafio),
    el('p', {},
      el('button', { class: 'botao secundario', style: 'padding:6px 12px', onclick: (ev) => conferir(ev.currentTarget, b, r.trabalho) }, t('Conferir este hash', 'Verify this hash')),
      el('span', { class: 'resultado-conferencia', style: 'margin-left:10px' })),
    b.epoca?.ancora ? el('div', { class: 'caixa-ancora' },
      el('div', { class: 'rotulo' }, t('Âncora na blockchain', 'Anchor on the blockchain')),
      el('p', {}, b.numero === b.epoca.ancora.bloco
        ? t(`O hash deste bloco foi gravado no contrato no registro #${inteiro(b.epoca.numero)}. Ninguém consegue mais mudar este bloco nem os anteriores sem que o hash deixe de bater.`, `This block's hash was stored in the contract in registration #${inteiro(b.epoca.numero)}. Nobody can change this block or the earlier ones anymore without the hash no longer matching.`)
        : el('span', {}, t(`O registro #${inteiro(b.epoca.numero)} gravou no contrato o hash do bloco `, `Registration #${inteiro(b.epoca.numero)} stored in the contract the hash of block `),
            el('a', { href: link(`/blocos?bloco=${b.epoca.ancora.bloco}`), onclick: (ev) => { ev.preventDefault(); abrir(b.epoca.ancora.bloco); } }, '#' + inteiro(b.epoca.ancora.bloco)),
            t('. Como cada hash leva o anterior, este bloco ficou travado junto.', '. Since each hash includes the previous one, this block got locked along with it.'))),
      el('p', {},
        el('button', { class: 'botao secundario', style: 'padding:6px 12px', onclick: (ev) => conferirAncora(ev.currentTarget, b.epoca) }, t('Conferir a âncora na blockchain', 'Verify the anchor on the blockchain')),
        el('span', { class: 'resultado-conferencia', style: 'margin-left:10px' }))) : '',
    urlReg ? el('p', {}, el('a', { href: urlReg, rel: 'noopener' }, t('Ver o registro na blockchain', 'View the registration on the blockchain'))) : '',
    el('h3', { style: 'margin-top:14px' }, t('Quem minerou', 'Who mined')),
    el('div', { class: 'tabela-rola' }, el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, t('Endereço', 'Address')), el('th', { class: 'dir' }, 'Hashes'), el('th', { class: 'dir' }, t('Parte', 'Share')), el('th', { class: 'dir' }, t('Ganhou', 'Earned')))),
      el('tbody', {}, ...r.trabalho.map((w) => el('tr', {},
        el('td', {}, nomeOuEndereco(w.conta, ap, true), marcaCriador(w.conta)),
        el('td', { class: 'dir' }, hashes(w.hashes)),
        el('td', { class: 'dir' }, pct(w.peso / b.peso_total)),
        el('td', { class: 'dir' }, formatarGrao(w.ganho, 4)),
      ))),
    )),
  );
  caixa.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** Recalcula o hash no navegador com os dados públicos do bloco e compara com o informado.
 *  Nos blocos da fase 4 em diante, confere também cada share (nonce) de cada minerador. */
async function conferir(botao, b, trabalho) {
  const saida = botao.nextElementSibling;
  try {
    const calculado = hashDoBloco({ numero: b.numero, minuto: b.minuto, desafio: b.desafio, recompensa: b.recompensa, anterior: b.anterior, trabalho, compromisso: b.compromisso || null });
    if (calculado !== b.hash) {
      saida.className = 'resultado-conferencia erro-texto';
      saida.textContent = t('✗ Não confere! Calculado: ', '✗ Does not match! Calculated: ') + calculado;
      return;
    }
    let extra = '';
    if (b.compromisso) {
      saida.className = 'resultado-conferencia';
      saida.textContent = t('Conferindo as shares…', 'Checking the shares…');
      const [linha] = await fetch(`/api/conferir/blocos?de=${b.numero}&ate=${b.numero}`).then((x) => x.json());
      const shares = linha?.[7] || [];
      const est = await fetch('/api/estado').then((x) => x.json());
      if (compromissoDasShares(shares.map(([conta, tt, nonces]) => ({ conta, t: tt, nonces }))) !== b.compromisso) throw new Error(t('o compromisso refeito das shares não é o do bloco', 'the commitment rebuilt from the shares is not the block\'s'));
      let n = 0;
      for (const [conta, tt, nonces] of shares) {
        const r = pesoDoTrabalho({ desafio: b.desafio, conta, t: tt, nonces, dificMin: est.dificMin });
        const esperado = trabalho.find((x) => x.conta === conta)?.peso;
        if (r.erro || r.peso !== esperado) throw new Error(t(`o trabalho de ${conta} não confere (${r.erro || `peso ${esperado}, shares valem ${r.peso}`})`, `the work of ${conta} does not match (${r.erro || `weight ${esperado}, shares are worth ${r.peso}`})`));
        n += nonces.length;
      }
      extra = t(` As ${inteiro(n)} shares também conferem: cada minerador recebeu pelo trabalho que mandou.`, ` The ${inteiro(n)} shares also match: each miner was paid for the work they sent.`);
    }
    saida.className = 'resultado-conferencia ok';
    saida.textContent = t('✓ Confere: o hash calculado no seu navegador é igual ao do bloco.', '✓ Matches: the hash calculated in your browser equals the block\'s.') + extra;
  } catch (e) {
    saida.className = 'resultado-conferencia erro-texto';
    saida.textContent = t('Não foi possível conferir: ', 'Could not verify: ') + e.message;
  }
}

const TOPICO_PUBLICADO = keccak256(toBytes('Publicado(uint64,uint64,uint256,bytes32,bytes32)'));
// contrato versão 3 e 4: a transação do registro emite Proposto (os dados começam igual: blocos, total, raiz, hash)
const TOPICO_PROPOSTO = keccak256(toBytes('Proposto(uint64,uint64,uint256,bytes32,bytes32,uint64)'));

/**
 * Lê na blockchain (por uma RPC pública, sem passar pelo servidor do Grão) o evento do registro
 * e compara o hash gravado com o hash do bloco ancorado que o explorador mostra.
 */
async function conferirAncora(botao, ep) {
  const saida = botao.nextElementSibling;
  saida.className = 'resultado-conferencia';
  saida.textContent = t('Consultando a blockchain…', 'Querying the blockchain…');
  try {
    const rpc = RPC_PUBLICA[chainId];
    if (!rpc) throw new Error(t('rede sem RPC pública conhecida', 'network without a known public RPC'));
    const r = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [ep.tx] }) }).then((x) => x.json());
    const log = r.result?.logs?.find((l) => l.topics[0] === TOPICO_PROPOSTO || l.topics[0] === TOPICO_PUBLICADO);
    if (!log) throw new Error(t('evento do registro não encontrado na transação', 'registration event not found in the transaction'));
    const palavras = log.data.slice(2).match(/.{64}/g);
    const blocoGravado = Number(BigInt('0x' + palavras[0]));
    const hashGravado = '0x' + palavras[3];
    const { info } = await pedir(`/api/bloco/${blocoGravado}`);
    const ok = info && info.hash === hashGravado;
    saida.className = 'resultado-conferencia ' + (ok ? 'ok' : 'erro-texto');
    saida.textContent = ok
      ? t(`✓ Confere: o contrato gravou para o bloco #${inteiro(blocoGravado)} o hash ${hashGravado.slice(0, 10)}…, igual ao deste explorador.`, `✓ Matches: the contract stored for block #${inteiro(blocoGravado)} the hash ${hashGravado.slice(0, 10)}…, the same as this explorer.`)
      : t(`✗ Não confere! O contrato gravou ${hashGravado} para o bloco #${blocoGravado}.`, `✗ Does not match! The contract stored ${hashGravado} for block #${blocoGravado}.`);
  } catch (e) {
    saida.className = 'resultado-conferencia erro-texto';
    saida.textContent = t('Não foi possível conferir: ', 'Could not verify: ') + e.message;
  }
}

$('b-busca').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const n = Number(String($('b-numero').value).replace(/\D/g, ''));
  if (n > 0) abrir(n);
});

const params = new URLSearchParams(location.search);
antes = Number(params.get('antes')) || null;
Promise.all([topo(), lista()]).then(() => {
  const n = Number(params.get('bloco'));
  if (n > 0) abrir(n);
}).catch(() => {});

// a página mais nova se atualiza sozinha
setInterval(() => {
  topo().catch(() => {});
  if (!antes) lista().catch(() => {});
}, 20000);
