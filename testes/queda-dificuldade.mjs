// Queda rápida da dificuldade (comum/trabalho.js, tDoMinuto): simulação com a queda real de 16/12/2026,
// sem servidor, sem blockchain e sem minerar.  docker run --rm -v $PWD:/w -w /w node:20 node testes/queda-dificuldade.mjs
import assert from 'node:assert/strict';
import { tDoMinuto, tPeloHistorico, pesoDaShare, JANELA_HISTORICO as J } from '../comum/trabalho.js';

const D = 16, TETO = 5000;
let semente = 12345;
const ale = () => { semente = (semente + 0x6D2B79F5) | 0; let t = Math.imul(semente ^ (semente >>> 15), 1 | semente); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const normal = () => Math.sqrt(-2 * Math.log(1 - ale())) * Math.cos(2 * Math.PI * ale());
const poisson = (l) => { if (l > 50) return Math.max(0, Math.round(l + Math.sqrt(l) * normal())); let k = 0, p = Math.exp(-l), s = p; const u = ale(); while (u > s && k < 500) { p *= l / ++k; s += p; } return k; };

/** ritmo(m): peso por minuto que a máquina consegue. Devolve, por minuto, { t, shares, peso }. */
function simular(ritmo, minutos, quedaDesde) {
  const hist = [], saida = [];
  for (let m = 100; m < 100 + minutos; m++) {
    const recentes = [];
    for (let k = hist.length - 1; k >= 0 && recentes.length < J.blocos; k--) {
      if (hist[k][0] < m - J.de) break;
      if (hist[k][0] <= m - J.ate) recentes.push(hist[k]);
    }
    const t = tDoMinuto({ dificMin: D, minuto: m, recentes, quedaDesde });
    const r = ritmo(m - 100), shares = r ? poisson(r / pesoDaShare(t, D)) : 0, peso = Math.min(shares, TETO) * pesoDaShare(t, D);
    if (peso) hist.push([m, peso]);
    saida.push({ t, shares, peso, r });
  }
  return saida;
}
const RODADAS = 1000;
function medir(nome, ritmo, minutos, de, ate) {
  const r = {};
  for (const [regra, desde] of [['antiga', null], ['nova', 0]]) {
    let vazios = 0, pior = 0, maxShares = 0, somaShares = 0, peso = 0, justo = 0, n = 0;
    for (let i = 0; i < RODADAS; i++) {
      let v = 0;
      simular(ritmo, minutos, desde).slice(de, ate).forEach((x) => { if (x.r) { n++; if (!x.shares) v++; somaShares += x.shares; maxShares = Math.max(maxShares, x.shares); peso += x.peso; justo += x.r; } });
      vazios += v; pior = Math.max(pior, v);
    }
    r[regra] = { vazios: vazios / RODADAS, pior, sharesMin: somaShares / n, maxShares, pago: peso / justo };
  }
  console.log(nome);
  for (const k of ['antiga', 'nova']) { const x = r[k]; console.log(`  ${k.padEnd(6)} minutos vazios: ${x.vazios.toFixed(1)} em média, ${x.pior} no pior caso | shares/min ${x.sharesMin.toFixed(0)}, máx ${x.maxShares} | pago/justo ${(x.pago * 100).toFixed(1)}%`); }
  return r;
}
const RAPIDA = 1_450_000;
const a = medir('queda de hoje: 1,45 mi → 8,5 mil de peso por minuto (1 hora depois da queda)', (i) => (i < 30 ? RAPIDA : 8_500), 90, 30, 90);
assert.ok(a.nova.vazios < a.antiga.vazios / 3);
const b = medir('queda menor: 1,45 mi → 100 mil', (i) => (i < 30 ? RAPIDA : 100_000), 90, 30, 90);
assert.ok(b.nova.vazios <= b.antiga.vazios);
const c = medir('ritmo constante', () => RAPIDA, 180, 30, 180);
assert.ok(c.nova.vazios === 0 && Math.abs(c.nova.pago - 1) < 0.01 && c.nova.maxShares < 150);
const d = medir('máquina fraca e constante (30 por minuto)', () => 30, 180, 30, 180);
assert.ok(d.nova.vazios <= d.antiga.vazios && Math.abs(d.nova.pago - 1) < 0.01);
for (const p of [1, 3, 10, 40]) {
  const e = medir(`pausa de ${p} min e volta com a máquina rápida`, (i) => (i >= 30 && i < 30 + p ? 0 : RAPIDA), 70 + p, 30, 70 + p);
  assert.ok(e.nova.maxShares < TETO / 2 && Math.abs(e.nova.pago - 1) < 0.01, 'a volta não pode bater no teto de shares');
}
const f = medir('subida: 8,5 mil → 1,45 mi', (i) => (i < 30 ? 8_500 : RAPIDA), 90, 30, 90);
assert.ok(f.nova.maxShares <= f.antiga.maxShares * 1.5);
medir('endereço novo e rápido', () => 60_000, 60, 0, 60);

// antes do minuto de início e sem a configuração, a conta é a antiga, bit a bit
for (let i = 0; i < 50_000; i++) {
  const n = Math.floor(ale() * 11), rec = []; let m = 998;
  for (let k = 0; k < n; k++) { m -= Math.floor(ale() * 5) + (k ? 1 : 0); if (m >= 1000 - J.de) rec.push([m, Math.ceil(2 ** (ale() * 22))]); }
  const velho = tPeloHistorico(D, rec.map((x) => x[1]));
  for (const q of [null, undefined, 1001]) assert.equal(tDoMinuto({ dificMin: D, minuto: 1000, recentes: rec, quedaDesde: q }), velho);
  const novo = tDoMinuto({ dificMin: D, minuto: 1000, recentes: rec, quedaDesde: 1000 });
  assert.ok(Number.isInteger(novo) && novo >= D && novo <= velho, 'a regra nova só baixa, nunca sobe');
}
console.log('\nqueda-dificuldade: tudo ok');
