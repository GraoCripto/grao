// Confere o hasher otimizado contra o SHA-256 de referência e a curva contra os números esperados.
import { sha256 } from '../servidor/node_modules/@noble/hashes/sha256.js';
import { randomBytes } from 'node:crypto';
import { criarHasher, zerosIniciais } from '../comum/hasher.js';
import { emissaoAte, recompensaDoBloco, formatarGrao, MAXIMO } from '../comum/curva.js';
import assert from 'node:assert/strict';

let ok = 0;
for (let k = 0; k < 200; k++) {
  const d = randomBytes(32), c = randomBytes(20);
  const hs = criarHasher(d, c);
  for (const [lo, hi] of [[0, 0], [1, 0], [0xffffffff, 0], [randomBytes(4).readUInt32LE(), randomBytes(4).readUInt32LE()]]) {
    const buf = Buffer.concat([d, c, Buffer.alloc(8)]);
    buf.writeUInt32LE(lo, 52); buf.writeUInt32LE(hi, 56);
    const ref = Buffer.from(sha256(buf));
    const [h0, h1] = hs.hash(lo | 0, hi | 0);
    assert.equal(h0 >>> 0, ref.readUInt32BE(0)); assert.equal(h1 >>> 0, ref.readUInt32BE(4));
    ok++;
  }
}
// buscar acha exatamente os nonces certos
const d = randomBytes(32), c = randomBytes(20);
const { achados } = criarHasher(d, c).buscar(0, 0, 200000, 12);
for (const n of achados) {
  const buf = Buffer.concat([d, c, Buffer.alloc(8)]); buf.writeBigUInt64LE(n, 52);
  const h = Buffer.from(sha256(buf));
  assert.ok(zerosIniciais(h.readInt32BE(0), h.readInt32BE(4)) >= 12);
}
assert.ok(achados.length > 20 && achados.length < 100, 'esperado ~49 achados com 12 bits');

// curva
assert.equal(formatarGrao(recompensaDoBloco(1), 0), '6.593');
assert.ok(emissaoAte(1_051_200) < MAXIMO / 2n && MAXIMO / 2n - emissaoAte(1_051_200) < 10n ** 17n);
assert.ok(emissaoAte(1e9) < MAXIMO);
let ant = 0n; for (let n = 1; n < 5000; n += 7) { const e = emissaoAte(n); assert.ok(e >= ant); ant = e; }

// velocidade
const hs = criarHasher(d, c); const t0 = performance.now(); hs.buscar(0, 0, 1_000_000, 64);
const s = (performance.now() - t0) / 1000;
console.log(`hasher confere com a referência em ${ok} casos; ${achados.length} achados corretos; curva ok; velocidade ~${Math.round(1 / s * 1000)} mil hashes/s (1 núcleo)`);
