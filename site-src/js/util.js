// Utilidades comuns das páginas do site do GRAO.
import { formatarGrao as formatarGraoPT } from '../../comum/curva.js';

// Idioma: as páginas em inglês ficam em /en/... (o resto do site é português)
export const EN = /^\/en(\/|$)/.test(location.pathname);
export const t = (pt, en) => (EN ? en : pt);
export const LOCALE = EN ? 'en-US' : 'pt-BR';
/** Link interno no idioma da página: link('/minerar') → '/en/minerar' no inglês. */
export const link = (caminho) => (EN ? '/en' + (caminho === '/' ? '' : caminho) : caminho);
/** Mensagem de erro do servidor (sempre em português) traduzida quando a página é em inglês. */
const ERROS_EN = [
  [/endereço inválido|conta inválida/i, 'Invalid address.'],
  [/muitos pedidos/i, 'Too many requests, wait a minute.'],
  [/taxa grátis de hoje acabou/i, 'Today\'s free fees ran out; use your own wallet with ETH or try tomorrow.'],
  [/limite de .* saques sem taxa/i, 'Daily limit of fee-free withdrawals for this account reached; it resets tomorrow.'],
  [/limite de .* envios sem taxa/i, 'Daily limit of fee-free sends for this wallet reached; it resets tomorrow.'],
  [/limite de operações sem taxa/i, 'Daily limit of fee-free operations for this connection reached.'],
  [/taxa grátis está sem saldo/i, 'The free-fee wallet is out of funds right now; try later or use your own wallet with ETH.'],
  [/nada novo para sacar/i, 'Nothing new to withdraw: what was unlocked was already withdrawn.'],
  [/ainda não há GRAO confirmado/i, 'There is no confirmed GRAO in the contract for this account yet.'],
  [/registro novo está saindo/i, 'A new registration is coming out right now; try again in a minute.'],
  [/saldo de GRAO insuficiente/i, 'Not enough GRAO in this wallet.'],
  [/não confere/i, 'The signature does not match.'],
  [/venceu ou tem prazo/i, 'The signature expired; try again.'],
  [/queimaria o GRAO/i, 'That destination would burn the GRAO; choose another address.'],
  [/já existe uma carteira/i, 'There is already a wallet in this browser.'],
  [/palavras não conferem/i, 'The words do not match: check that they are 12 English words, separated by spaces, in the right order.'],
  [/pelo menos 6 caracteres/i, 'The password needs at least 6 characters.'],
  [/está trancada/i, 'This browser\'s wallet is locked: type the password.'],
  [/não deixa guardar dados/i, 'This browser does not allow storing data (private window?); the wallet was not created.'],
  [/registro não encontrado/i, 'Registration not found.'],
  [/não encontrad/i, 'Not found.'],
  [/nenhuma época publicada/i, 'No registration published yet.'],
  [/assinatura não confere/i, 'The signature does not match.'],
  [/já está ligada/i, 'This identity is already linked; to change it, sign the link with a new number.'],
  [/o destino tem que ser outro/i, 'The destination must be a different address.'],
  [/sem conexão com o servidor/i, 'no connection to the server'],
  [/a mineração ainda não começou/i, 'mining has not started yet'],
  [/minuto encerrado/i, 'minute already closed'],
  [/pedido de pagamento desconhecido/i, 'Unknown payment request; reload the page.'], [/a taxa da rede mudou/i, 'The network fee changed; try again.'], [/taxa da rede está alta/i, 'The network fee is too high right now; try later.'], [/já foi enviado ou ficou velho/i, 'This payment was already sent or is too old; try again.'], [/pagamentos sem taxa por dia/i, 'You reached today\'s limit of fee-free payments; try tomorrow or use MetaMask.'],
  [/a identidade deste navegador não é/i, 'The identity in this browser is not the one of this account.'],
];
export function erroTxt(msg) {
  if (!EN) return msg;
  for (const [re, en] of ERROS_EN) if (re.test(msg)) return en;
  return msg.startsWith('erro ') ? 'error ' + msg.slice(5) : msg;
}
/** GRAO com separadores do idioma (1.234,5 no português; 1,234.5 no inglês). */
export function formatarGrao(wei, casas) {
  const s = formatarGraoPT(wei, casas);
  return EN ? s.replace(/[.,]/g, (c) => (c === '.' ? ',' : '.')) : s;
}

export const API = window.GRAO_API || '';

export async function pedir(caminho, corpo) {
  const r = await fetch(API + caminho, corpo ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(erroTxt(j.erro || `erro ${r.status}`)), { status: r.status });
  return j;
}

let estadoPromessa = null;
export function estado(forcar = false) {
  if (!estadoPromessa || forcar) estadoPromessa = pedir('/api/estado');
  return estadoPromessa;
}

export const $ = (id) => document.getElementById(id);
export const ehEndereco = (s) => /^0x[0-9a-fA-F]{40}$/.test(String(s || '').trim());
export const curto = (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '');
export const inteiro = (n) => Number(n).toLocaleString(LOCALE);

export function taxa(h) {
  if (!h) return '—';
  if (h >= 1e9) return (h / 1e9).toLocaleString(LOCALE, { maximumFractionDigits: 2 }) + ' GH/s';
  if (h >= 1e6) return (h / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 2 }) + ' MH/s';
  return Math.round(h / 1e3).toLocaleString(LOCALE) + ' kH/s';
}

export function exploradorEndereco(chainId, endereco) {
  if (chainId === 8453) return `https://basescan.org/address/${endereco}`;
  if (chainId === 84532) return `https://sepolia.basescan.org/address/${endereco}`;
  return null;
}
export function exploradorTx(chainId, tx) {
  if (chainId === 8453) return `https://basescan.org/tx/${tx}`;
  if (chainId === 84532) return `https://sepolia.basescan.org/tx/${tx}`;
  return null;
}

export const RPC_PUBLICA = { 8453: 'https://mainnet.base.org', 84532: 'https://sepolia.base.org' };

export function hora(unix) {
  return new Date(unix * 1000).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
}

/** Elemento seguro (sem innerHTML com dados de fora). */
export function el(tag, props = {}, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const f of filhos) e.append(f instanceof Node ? f : document.createTextNode(String(f)));
  return e;
}

// ---------------------------------------------------------------- apelidos (nome no lugar do endereço)
let apelidosPromessa = null;
/** { conta: nome } dos apelidos que aparecem no site (carregado uma vez por página). */
export function carregarApelidos() {
  if (!apelidosPromessa) apelidosPromessa = pedir('/api/apelidos').then((r) => Object.fromEntries(r.lista.map((a) => [a.conta, a.nome]))).catch(() => ({}));
  return apelidosPromessa;
}
/** Nome (com o endereço curto ao lado) ou só o endereço. */
export function nomeOuEndereco(conta, ap, completo = false) {
  const nome = conta && ap ? ap[conta.toLowerCase()] : null;
  return nome
    ? el('span', { class: 'g-nome', title: conta }, el('span', { class: 'g-nome-texto' }, nome), el('span', { class: 'mono g-nome-end' }, ' ' + curto(conta)))
    : el('span', { class: 'mono', title: conta || '' }, completo ? conta : curto(conta));
}
