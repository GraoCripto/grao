// Livro: todas as movimentações de GRAO (evento Transfer, guardado pelo servidor).
import { $, pedir, formatarGrao, inteiro, el, exploradorTx, curto, t, LOCALE, link, ehEndereco, carregarApelidos, nomeOuEndereco } from './util.js';

const ZERO = '0x0000000000000000000000000000000000000000';
const NOMES = {
  saque: ['Saque', 'Withdrawal'],
  queima: ['Queima', 'Burn'],
  mineradores: ['Para os mineradores', 'To the miners'],
  compra: ['Compra', 'Buy'],
  venda: ['Venda', 'Sell'],
  'liquidez-entrou': ['Pôs na pool', 'Added to pool'],
  'liquidez-saiu': ['Tirou da pool', 'Removed from pool'],
  transferencia: ['Transferência', 'Transfer'],
};

let info = null; // última resposta (contrato, pool, chainId)
let ap = {};
let proxima = null;
let filtro = { tipo: '', conta: '' };

const quando = (s) => (s ? new Date(s * 1000).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const eth = (wei) => {
  const n = Number(BigInt(wei)) / 1e18;
  return n.toLocaleString(LOCALE, { maximumFractionDigits: n < 0.001 ? 8 : 6 }) + ' ETH';
};

/** Endereço clicável (filtra o livro por ele), com nomes para o contrato, a pool e o "nada". */
function quem(a) {
  if (!a || a === ZERO) return el('span', { class: 'suave' }, '—');
  if (info && a === info.contrato) return el('span', { class: 'lv-especial', title: a }, t('Contrato do Grão', 'Grão contract'));
  if (info && a === info.pool) return el('span', { class: 'lv-especial', title: a }, t('Pool da Uniswap', 'Uniswap pool'));
  const b = el('button', { type: 'button', class: 'lv-conta', title: t('Ver só esta carteira', 'Show only this wallet') }, nomeOuEndereco(a, ap));
  b.addEventListener('click', () => { $('l-conta').value = ap[a] || a; filtro.conta = a; recarregar(); });
  return b;
}

function linha(m) {
  const url = exploradorTx(info.chainId, m.tx);
  const valor = el('td', { class: 'dir' }, el('strong', {}, formatarGrao(m.valor, 2)));
  if (m.eth) valor.append(el('div', { class: 'suave lv-eth' }, (m.tipo === 'compra' ? t('pagou ', 'paid ') : t('recebeu ', 'got ')) + eth(m.eth)));
  const tipo = el('td', {}, el('span', { class: 'lv-tipo lv-' + m.tipo }, t(...NOMES[m.tipo] || [m.tipo, m.tipo])));
  if (m.motivo) {
    let txt = null;
    if ('mensagem' in m.motivo) txt = m.motivo.mensagem ? el('a', { href: link('/blocos') + '?bloco=' + m.motivo.mensagem }, t(`mensagem no bloco #${inteiro(m.motivo.mensagem)}`, `message in block #${inteiro(m.motivo.mensagem)}`)) : t('mensagem', 'message');
    else if ('apelido' in m.motivo) txt = m.motivo.apelido ? t(`apelido "${m.motivo.apelido}"`, `nickname "${m.motivo.apelido}"`) : t('apelido', 'nickname');
    if (txt) tipo.append(el('div', { class: 'suave lv-motivo' }, txt));
  }
  return el('tr', {},
    el('td', { class: 'lv-quando' }, quando(m.quando)),
    tipo,
    el('td', { 'data-r': t('De', 'From') }, quem(m.de)),
    el('td', { 'data-r': t('Para', 'To') }, quem(m.para)),
    valor,
    el('td', {}, url ? el('a', { href: url, rel: 'noopener', class: 'mono' }, curto(m.tx)) : el('span', { class: 'mono' }, curto(m.tx))));
}

function consulta(antes) {
  const q = new URLSearchParams({ limite: antes ? '50' : '20' });
  if (filtro.tipo) q.set('tipo', filtro.tipo);
  if (filtro.conta) q.set('conta', filtro.conta);
  if (antes) q.set('antes', String(antes));
  return pedir('/api/livro?' + q);
}

/** Parte de um saldo no total, em %; pedacinho que arredondaria para 0 vira "< 0,1%". */
function parte(v, total) {
  if (!total) return '—';
  const p = Number((v * 100000n) / total) / 1000;
  return v > 0n && p < 0.1 ? '< ' + (0.1).toLocaleString(LOCALE) + '%' : p.toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + '%';
}

function resumo(r) {
  info = r;
  const tt = r.totais;
  $('l-existe').textContent = formatarGrao(tt.existe, 0);
  $('l-carteiras').textContent = t(`em ${inteiro(tt.carteiras)} carteira(s) e na pool`, `in ${inteiro(tt.carteiras)} wallet(s) and the pool`);
  $('l-criado').textContent = formatarGrao(tt.criado, 0);
  $('l-queimado').textContent = formatarGrao(tt.queimado, 0);
  $('l-trocas').textContent = formatarGrao(tt.comprado, 0) + ' / ' + formatarGrao(tt.vendido, 0);
  $('l-trocas-qtd').textContent = t(`${inteiro(tt.quantidade.compra || 0)} compra(s) · ${inteiro(tt.quantidade.venda || 0)} venda(s)`, `${inteiro(tt.quantidade.compra || 0)} buy(s) · ${inteiro(tt.quantidade.venda || 0)} sell(s)`);
  $('l-lido').textContent = t(`Lido até o bloco ${inteiro(r.lidoAteBloco)} da Base.`, `Read up to Base block ${inteiro(r.lidoAteBloco)}.`);
  const total = BigInt(tt.existe || '0');
  $('l-detentores').replaceChildren(...(r.detentores.length ? r.detentores.map((d, i) => el('tr', {},
    el('td', {}, String(i + 1)),
    el('td', {}, quem(d.conta)),
    el('td', { class: 'dir' }, formatarGrao(d.saldo, 0)),
    el('td', { class: 'dir' }, parte(BigInt(d.saldo), total)),
  )) : [el('tr', {}, el('td', { colspan: '4', class: 'suave' }, t('Ninguém tem GRAO ainda.', 'Nobody holds GRAO yet.')))]));
}

function mostrar(r, juntar) {
  info = r;
  proxima = r.proxima;
  const linhas = r.lista.map(linha);
  if (juntar) $('l-lista').append(...linhas);
  else $('l-lista').replaceChildren(...(linhas.length ? linhas : [el('tr', {}, el('td', { colspan: '6', class: 'suave' }, t('Nenhuma movimentação com esse filtro.', 'No movements for this filter.')))]));
  $('l-mais').hidden = !proxima;
}

function guardarNaUrl() {
  const q = new URLSearchParams();
  if (filtro.tipo) q.set('tipo', filtro.tipo);
  if (filtro.conta) q.set('conta', filtro.conta);
  history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : ''));
}

async function recarregar() {
  guardarNaUrl();
  $('l-erro').hidden = true;
  const r = await consulta(null);
  resumo(r);
  mostrar(r, false);
}

/** Texto da busca → endereço (aceita apelido, sem diferença de maiúscula). */
function contaDoTexto(s) {
  s = s.trim();
  if (!s) return '';
  if (ehEndereco(s)) return s.toLowerCase();
  const alvo = s.toLowerCase();
  const achado = Object.entries(ap).find(([, nome]) => nome.toLowerCase() === alvo);
  return achado ? achado[0] : null;
}

$('l-filtro').addEventListener('submit', (e) => {
  e.preventDefault();
  const c = contaDoTexto($('l-conta').value);
  if (c === null) {
    $('l-erro').textContent = t('Não achei essa carteira nem esse apelido.', "Couldn't find that wallet or nickname.");
    $('l-erro').hidden = false;
    return;
  }
  filtro = { tipo: $('l-tipo').value, conta: c };
  recarregar().catch(erro);
});
$('l-limpar').addEventListener('click', () => {
  $('l-tipo').value = '';
  $('l-conta').value = '';
  filtro = { tipo: '', conta: '' };
  recarregar().catch(erro);
});
$('l-tipo').addEventListener('change', () => { filtro.tipo = $('l-tipo').value; recarregar().catch(erro); });
$('l-mais').addEventListener('click', async () => {
  $('l-mais').disabled = true;
  try { mostrar(await consulta(proxima), true); } catch (e) { erro(e); } finally { $('l-mais').disabled = false; }
});

function erro(e) {
  $('l-erro').textContent = e.message;
  $('l-erro').hidden = false;
}

(async () => {
  ap = await carregarApelidos();
  const q = new URLSearchParams(location.search);
  const tipo = q.get('tipo') || '';
  if ([...$('l-tipo').options].some((o) => o.value === tipo)) $('l-tipo').value = tipo;
  const c = q.get('conta') || '';
  filtro = { tipo: $('l-tipo').value, conta: ehEndereco(c) ? c.toLowerCase() : '' };
  if (filtro.conta) $('l-conta').value = ap[filtro.conta] || filtro.conta;
  await recarregar();
})().catch((e) => $('l-lista').replaceChildren(el('tr', {}, el('td', { colspan: '6', class: 'erro-texto' }, e.message))));

// atualiza os números e a primeira página a cada minuto, se a pessoa não carregou mais páginas
setInterval(async () => {
  try {
    const r = await consulta(null);
    resumo(r);
    if ($('l-lista').children.length <= r.lista.length) mostrar(r, false);
  } catch { /* tenta de novo no próximo minuto */ }
}, 60_000);
