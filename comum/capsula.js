// Cápsula do tempo: regras e cifra. A carta é fechada no navegador de quem escreve (AES-GCM, 256 bits)
// e a chave só existe no link do cartão, depois do "#", que o navegador nunca manda ao servidor.
//   - o servidor guarda a carta fechada e só a entrega depois da data;
//   - quem tem o cartão tem a chave, mas não tem a carta antes da data.
// Nem um nem outro lê sozinho antes da hora.
import { keccak256, toBytes } from 'viem';

export const ANOS_MAX = 5;
export const TEXTO_BYTES_MAX = 9000; // com o desenho (desenho.js), cabe no limite de 40 KB deste pedido
export const PARA_MAX = 60, DE_MAX = 60;
export const CORES = ['vermelho', 'azul', 'verde', 'dourado'];
export const PAPEIS = ['classico', 'antigo', 'noite', 'flores'], LETRAS = ['simples', 'mao', 'maquina'];
export const PRECO_BASE = 5000, PRECO_ANO = 1000;
const ANO = 365.25 * 86400;
export const BLOCOS_POR_CARTA = 10, CARTAS_MINERANDO_DIA = 3; // carta ganha minerando: vale na hora, sem esperar o registro

export const refDaCarta = (id) => keccak256(toBytes('GRAO-CARTA:' + id));

/** Meia-noite de Brasília do dia "AAAA-MM-DD" (unix), ou null. */
export function diaParaUnix(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d ?? ''));
  if (!m) return null;
  const x = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 3));
  return x.getUTCMonth() === +m[2] - 1 && x.getUTCDate() === +m[3] ? x.getTime() / 1000 : null;
}
/** Preço em GRAO, ou null se a data não serve (de hoje, no dia de Brasília, até 5 anos). Hoje não tem espera a pagar. */
export function precoDaCarta(abreEm, agora) {
  const s = abreEm - agora;
  if (s > -86400 && s <= 0) return PRECO_BASE;
  if (!(s > 0) || s > ANOS_MAX * ANO + 2 * 86400) return null;
  return PRECO_BASE + PRECO_ANO * Math.min(ANOS_MAX, Math.ceil(s / ANO));
}

const b64 = (u) => { let s = ''; for (const b of u) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const deB64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export const novaChave = () => b64(crypto.getRandomValues(new Uint8Array(32)));
const importar = (chave) => crypto.subtle.importKey('raw', deB64(chave), 'AES-GCM', false, ['encrypt', 'decrypt']);

/** parte ('capa' ou 'corpo') entra na conferência: não dá para trocar uma pela outra. */
export async function fechar(chave, parte, valor) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: toBytes(parte) }, await importar(chave), toBytes(JSON.stringify(valor)));
  return `${b64(iv)}.${b64(new Uint8Array(c))}`;
}
export async function abrir(chave, parte, fechado) {
  const [iv, c] = fechado.split('.');
  const p = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64(iv), additionalData: toBytes(parte) }, await importar(chave), deB64(c));
  return JSON.parse(new TextDecoder().decode(p));
}
/** Link do cartão: #<id>.<chave> */
export const lerCartao = (hash) => { const m = /^#?([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/.exec(hash || ''); return m ? { id: m[1], chave: m[2] } : null; };
