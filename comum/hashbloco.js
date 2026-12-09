// Hash de cada bloco do Grão, encadeado no bloco anterior (como numa blockchain).
//
// hash = sha256( "GRAO-BLOCO-v1"
//              ‖ número do bloco   (8 bytes, big-endian)
//              ‖ minuto            (8 bytes, big-endian; minutos desde o lançamento)
//              ‖ desafio do minuto (32 bytes)
//              ‖ recompensa        (32 bytes, big-endian, em unidades de 10^-18 GRAO)
//              ‖ hash do anterior  (32 bytes; o bloco 1 usa 32 bytes zero)
//              ‖ para cada minerador, em ordem crescente de endereço:
//                  endereço (20 bytes) ‖ peso (8 bytes) ‖ ganho (32 bytes) )
//
// Desde a fase 4 (GRAO-BLOCO-v2), o bloco também guarda o compromisso das shares (ver trabalho.js):
// hash = sha256( "GRAO-BLOCO-v2" ‖ … tudo igual ao v1 … ‖ compromisso das shares (32 bytes) ).
// Blocos sem compromisso (os de antes da fase 4) continuam no v1.
//
// Mudar qualquer coisa de um bloco antigo (quem minerou, quanto ganhou) muda o hash dele
// e o de todos os blocos seguintes. O mesmo código roda no servidor e no navegador,
// então qualquer pessoa pode recalcular e conferir.
import { sha256 } from '@noble/hashes/sha256';

export const PREFIXO = 'GRAO-BLOCO-v1';
export const PREFIXO_V2 = 'GRAO-BLOCO-v2';
export const HASH_ZERO = '0x' + '0'.repeat(64);

function hexParaBytes(hex, tamanho) {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (h.length !== tamanho * 2) throw new Error(`esperado ${tamanho} bytes em ${hex}`);
  const b = new Uint8Array(tamanho);
  for (let i = 0; i < tamanho; i++) b[i] = parseInt(h.substr(i * 2, 2), 16);
  return b;
}

function inteiroBE(valor, tamanho) {
  let v = BigInt(valor);
  if (v < 0n) throw new Error('valor negativo no hash do bloco');
  const b = new Uint8Array(tamanho);
  for (let i = tamanho - 1; i >= 0; i--) { b[i] = Number(v & 0xffn); v >>= 8n; }
  if (v !== 0n) throw new Error('valor grande demais para ' + tamanho + ' bytes');
  return b;
}

/**
 * @param {{numero:number, minuto:number, desafio:string, recompensa:string|bigint,
 *          anterior:string, trabalho:{conta:string, peso:number, ganho:string|bigint}[], compromisso?:string|null}} b
 * @returns {string} hash em hex com 0x
 */
export function hashDoBloco(b) {
  const partes = [
    new TextEncoder().encode(b.compromisso ? PREFIXO_V2 : PREFIXO),
    inteiroBE(b.numero, 8),
    inteiroBE(b.minuto, 8),
    hexParaBytes(b.desafio, 32),
    inteiroBE(b.recompensa, 32),
    hexParaBytes(b.anterior, 32),
  ];
  const ordem = [...b.trabalho].sort((x, y) => (x.conta.toLowerCase() < y.conta.toLowerCase() ? -1 : 1));
  for (const t of ordem) {
    partes.push(hexParaBytes(t.conta.toLowerCase(), 20), inteiroBE(t.peso, 8), inteiroBE(t.ganho, 32));
  }
  if (b.compromisso) partes.push(hexParaBytes(b.compromisso, 32));
  const total = partes.reduce((s, p) => s + p.length, 0);
  const tudo = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) { tudo.set(p, pos); pos += p.length; }
  return '0x' + Array.from(sha256(tudo), (x) => x.toString(16).padStart(2, '0')).join('');
}
