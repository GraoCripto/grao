// Regras do trabalho que o servidor e a ferramenta de conferência aplicam do mesmo jeito (fase 4).
//
// 1. A dificuldade `t` de cada endereço em cada minuto é dada pelo servidor (auditoria C1, correção
//    definitiva). Ela sai só do histórico público do próprio endereço, então qualquer pessoa refaz a
//    conta: mediana do peso nos últimos 10 blocos do endereço com minuto entre m−61 e m−2 (o minuto
//    m−1 fica de fora porque ainda pode estar fechando quando o minuto m começa). O alvo é ~15 shares
//    por minuto. Como o `t` é conhecido antes do primeiro hash, ninguém escolhe o `t` depois de ver os
//    hashes. Em média, uma share de `t` bits vale o trabalho de 2^t hashes, qualquer que seja o `t`.
//    Desde o minuto `quedaDesde`, a dificuldade também cai depressa para quem ficou lento: ver tDoMinuto.
//
// 2. Compromisso das shares de cada bloco: um hash de todas as shares aceitas (endereço, `t` e nonces).
//    A partir da fase 4 ele entra no hash do bloco (GRAO-BLOCO-v2), que é ancorado no contrato a cada
//    registro. Com os nonces públicos, qualquer pessoa confere que o peso de cada minerador é mesmo
//    o trabalho que ele mandou.
import { sha256 } from '@noble/hashes/sha256';

export const ALVO_SHARES_MIN = 15;
export const JANELA_HISTORICO = { de: 61, ate: 2, blocos: 10 };
export const T_MAXIMO = 48;

/** `t` do minuto, a partir dos pesos (até 10) do endereço na janela. Sem histórico: o mínimo. */
export function tPeloHistorico(dificMin, pesos) {
  if (!pesos.length) return dificMin;
  const o = [...pesos].sort((a, b) => a - b);
  const mediana = o[o.length >> 1];
  const t = dificMin + Math.max(0, Math.floor(Math.log2(Math.max(1, mediana) / ALVO_SHARES_MIN)));
  return Math.min(T_MAXIMO, t);
}

// Queda rápida da dificuldade (a partir do minuto `quedaDesde`, publicado em /api/estado).
//
// Só com a mediana dos últimos 10 blocos, quem trocava uma máquina rápida por uma lenta ficava quase uma
// hora com a dificuldade da rápida: minuto sem share não vira bloco, então não entrava na conta
// (16/12/2026: 45 minutos vazios). Agora a referência é o MENOR valor entre a mediana e o ritmo dos 3
// últimos minutos (m−4 a m−2), em que minuto sem trabalho conta como zero. Se nesses 3 minutos não houve
// nada, a mediana cai pela metade a cada minuto parado, até 1/64: assim quem só fez uma pausa e volta
// com a máquina rápida manda no máximo ~2 mil shares no minuto, longe do teto de 5 mil.
// Para subir, nada muda (a mediana manda). O `t` continua saindo só do histórico público e continua
// conhecido antes do primeiro hash, e uma share de `t` bits continua valendo 2^t hashes.
export const QUEDA = { minutos: 3, cortesMax: 6 };

/**
 * `t` do endereço no minuto.
 * @param recentes até 10 pares [minuto, peso] do endereço, do mais novo para o mais antigo, dentro da JANELA_HISTORICO
 * @param quedaDesde minuto em que a queda rápida começa a valer (null: nunca)
 */
export function tDoMinuto({ dificMin, minuto, recentes, quedaDesde = null }) {
  const pesos = recentes.map(([, p]) => p);
  const antigo = tPeloHistorico(dificMin, pesos);
  if (!pesos.length || !Number.isInteger(quedaDesde) || minuto < quedaDesde) return antigo;
  const fim = minuto - JANELA_HISTORICO.ate;
  // endereço que acabou de começar: divide só pelos minutos desde o primeiro bloco dele
  const n = Math.min(QUEDA.minutos, fim - recentes[recentes.length - 1][0] + 1);
  let soma = 0;
  for (const [m, p] of recentes) if (m > fim - n) soma += p;
  if (soma > 0) return Math.min(antigo, tPeloHistorico(dificMin, [soma / n]));
  const parados = fim - recentes[0][0];
  return Math.max(dificMin, antigo - Math.min(QUEDA.cortesMax, parados));
}

/** Peso de uma share de `t` bits (dificMin vale 1). */
export const pesoDaShare = (t, dificMin) => 2 ** (t - dificMin);

function bytesDeHex(hex, n) {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = parseInt(h.substr(i * 2, 2), 16);
  return b;
}
export function zerosNoInicio(h) {
  let n = 0;
  for (const b of h) {
    if (b === 0) { n += 8; continue; }
    return n + Math.clz32(b) - 24;
  }
  return n;
}
/** Bits zero no começo de sha256(desafio ‖ endereço ‖ nonce em 8 bytes little-endian). */
export function zerosDaShare(desafioHex, contaHex, nonce) {
  const buf = new Uint8Array(60);
  buf.set(bytesDeHex(desafioHex, 32), 0);
  buf.set(bytesDeHex(contaHex, 20), 32);
  new DataView(buf.buffer).setBigUint64(52, BigInt(nonce), true);
  return zerosNoInicio(sha256(buf));
}

/**
 * Compromisso das shares de um bloco:
 *   sha256( "GRAO-SHARES-v1" ‖ para cada minerador, em ordem crescente de endereço:
 *           endereço (20) ‖ t (1) ‖ quantidade de nonces (4, big-endian) ‖ nonces em ordem crescente (8 cada, big-endian) )
 * @param {{conta:string, t:number, nonces:(bigint|string)[]}[]} lista
 */
export function compromissoDasShares(lista) {
  const ordem = [...lista].sort((a, b) => (a.conta.toLowerCase() < b.conta.toLowerCase() ? -1 : 1));
  const partes = [new TextEncoder().encode('GRAO-SHARES-v1')];
  for (const m of ordem) {
    const ns = m.nonces.map(BigInt).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const cab = new Uint8Array(25);
    cab.set(bytesDeHex(m.conta.toLowerCase(), 20), 0);
    cab[20] = m.t;
    new DataView(cab.buffer).setUint32(21, ns.length, false);
    partes.push(cab);
    const corpo = new Uint8Array(ns.length * 8);
    const dv = new DataView(corpo.buffer);
    ns.forEach((n, i) => dv.setBigUint64(i * 8, n, false));
    partes.push(corpo);
  }
  const tudo = new Uint8Array(partes.reduce((s, p) => s + p.length, 0));
  let pos = 0;
  for (const p of partes) { tudo.set(p, pos); pos += p.length; }
  return '0x' + Array.from(sha256(tudo), (x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * Confere o trabalho de um minerador num bloco: nonces distintos, dentro de 64 bits e todos com
 * pelo menos `t` bits zero. Devolve o peso que esse trabalho vale, ou { erro }.
 */
export function pesoDoTrabalho({ desafio, conta, t, nonces, dificMin }) {
  const vistos = new Set();
  for (const s of nonces) {
    let n;
    try { n = BigInt(s); } catch { return { erro: `nonce inválido ${s}` }; }
    if (n < 0n || n >= 2n ** 64n) return { erro: `nonce fora da faixa ${s}` };
    if (vistos.has(n)) return { erro: `nonce repetido ${s}` };
    vistos.add(n);
    if (zerosDaShare(desafio, conta, n) < t) return { erro: `nonce ${s} não tem ${t} bits zero` };
  }
  return { peso: vistos.size * pesoDaShare(t, dificMin) };
}
