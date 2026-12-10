// Prova de trabalho do GRAO: sha256(desafio[32] || conta[20] || nonce[8, little-endian])
// precisa começar com pelo menos `t` bits zero.
//
// Implementação própria e otimizada para esse formato fixo (60 bytes = 2 blocos SHA-256):
// os 13 primeiros passos do bloco 1 e o bloco 2 inteiro (só padding) são pré-calculados
// uma vez por desafio. Roda igual no navegador (Web Worker) e no Node.
// O servidor confere com outra implementação (@noble/hashes), então um erro aqui
// só faria o minerador perder shares, nunca ganhar a mais.

const K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const IV = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

const rotr = (x, n) => (x >>> n) | (x << (32 - n));
const bswap = (x) => ((x & 0xff) << 24) | ((x & 0xff00) << 8) | ((x >>> 8) & 0xff00) | (x >>> 24);

function expandir(W) {
  for (let i = 16; i < 64; i++) {
    const w15 = W[i - 15], w2 = W[i - 2];
    const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
    const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
    W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
  }
}

/** Converte hex (com ou sem 0x) em bytes. */
export function hexParaBytes(hex) {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  const b = new Uint8Array(h.length / 2);
  for (let i = 0; i < b.length; i++) b[i] = parseInt(h.substr(i * 2, 2), 16);
  return b;
}

/** Quantos bits zero no começo de um hash, dados os dois primeiros words (h0, h1). */
export function zerosIniciais(h0, h1) {
  if (h0 !== 0) return Math.clz32(h0);
  return 32 + Math.clz32(h1);
}

/**
 * Prepara a busca para um desafio e uma conta.
 * @param {Uint8Array} desafio 32 bytes
 * @param {Uint8Array} conta 20 bytes (endereço)
 */
export function criarHasher(desafio, conta) {
  const { base, meio, KW2 } = prepararDesafio(desafio, conta);

  const W = new Int32Array(64);

  /** hash do nonce (lo, hi) → devolve [h0, h1] */
  function hash(lo, hi) {
    W.set(base);
    W[13] = bswap(lo);
    W[14] = bswap(hi);
    expandir(W);
    let a = meio[0], b = meio[1], c = meio[2], d = meio[3], e = meio[4], f = meio[5], g = meio[6], h = meio[7];
    for (let i = 13; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    const s0 = (IV[0] + a) | 0, s1 = (IV[1] + b) | 0, s2 = (IV[2] + c) | 0, s3 = (IV[3] + d) | 0;
    const s4 = (IV[4] + e) | 0, s5 = (IV[5] + f) | 0, s6 = (IV[6] + g) | 0, s7 = (IV[7] + h) | 0;
    a = s0; b = s1; c = s2; d = s3; e = s4; f = s5; g = s6; h = s7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const t1 = (h + S1 + ((e & f) ^ (~e & g)) + KW2[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    return [(s0 + a) | 0, (s1 + b) | 0];
  }

  /**
   * Testa `quantos` nonces a partir de (lo, hi) e devolve os que têm >= t bits zero.
   * Nonce = hi * 2^32 + lo (o lo dá a volta e incrementa o hi).
   */
  function buscar(lo, hi, quantos, t) {
    const achados = [];
    lo >>>= 0; hi >>>= 0;
    for (let n = 0; n < quantos; n++) {
      const [h0, h1] = hash(lo | 0, hi | 0);
      if (zerosIniciais(h0, h1) >= t) achados.push(BigInt(hi) * 4294967296n + BigInt(lo));
      lo = (lo + 1) >>> 0;
      if (lo === 0) hi = (hi + 1) >>> 0;
    }
    return { achados, lo, hi };
  }

  return { hash, buscar };
}

/**
 * Parte do cálculo que não depende do nonce (usada também pela placa de vídeo):
 * words 0..12 e 15 do bloco 1, estado depois dos 13 primeiros passos e K+W do bloco 2 (só padding).
 */
export function prepararDesafio(desafio, conta) {
  const msg = new Uint8Array(52);
  msg.set(desafio, 0);
  msg.set(conta, 32);
  const base = new Int32Array(64);
  for (let i = 0; i < 13; i++) {
    base[i] = (msg[i * 4] << 24) | (msg[i * 4 + 1] << 16) | (msg[i * 4 + 2] << 8) | msg[i * 4 + 3];
  }
  base[15] = 0x80000000 | 0; // padding logo depois dos 60 bytes

  // estado depois dos 13 primeiros passos do bloco 1 (não dependem do nonce)
  let a = IV[0], b = IV[1], c = IV[2], d = IV[3], e = IV[4], f = IV[5], g = IV[6], h = IV[7];
  for (let i = 0; i < 13; i++) {
    const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
    const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + base[i]) | 0;
    const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
    const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
  }
  const meio = [a, b, c, d, e, f, g, h];

  // bloco 2: só padding e o tamanho (480 bits); a agenda inteira é fixa
  const W2 = new Int32Array(64);
  W2[15] = 480;
  expandir(W2);
  const KW2 = new Int32Array(64);
  for (let i = 0; i < 64; i++) KW2[i] = (K[i] + W2[i]) | 0;
  return { base, meio, KW2 };
}

export { K as K_SHA256, IV as IV_SHA256 };
