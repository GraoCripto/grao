// Desenho da Cápsula: guardar e ler dá o mesmo desenho; lixo vira "sem desenho".
import assert from 'node:assert/strict';
import * as D from '../comum/desenho.js';
for (let n = 0; n < 3000; n++) {
  const t = Array.from({ length: 1 + n % 5 }, () => ({ c: n % 6, g: n % 3, p: Array.from({ length: 1 + (Math.random() * 60 | 0) }, () => [Math.random() * 800, Math.random() * 400]) }));
  const g = D.guardar(t), l = D.ler(g);
  if (g.length > 8008) { assert.deepEqual(l, []); continue; }
  assert.equal(l.length, t.length); assert.equal(D.guardar(l), g);
  t.forEach((x, i) => { assert.deepEqual(l[i].p[0], x.p[0].map(Math.round)); assert.deepEqual(l[i].p.at(-1), x.p.at(-1).map(Math.round)); assert.equal(l[i].c, x.c); assert.equal(l[i].g, x.g); });
}
for (let n = 0; n < 20000; n++) { const r = D.ler(Buffer.from(Array.from({ length: Math.random() * 60 | 0 }, () => Math.random() * 256 | 0)).toString('base64')); for (const t of r) for (const [x, y] of t.p) assert(x >= 0 && x <= 800 && y >= 0 && y <= 400); }
for (const x of [undefined, null, 5, {}, '%%%', 'A'.repeat(1e6)]) assert.deepEqual(D.ler(x), []);
const reta = Array.from({ length: 500 }, (_, i) => [i, i / 2]); assert.equal(D.simplificar(reta).length, 2);
console.log('desenho: ok');
