// Muitas contas minúsculas: publica dois registros com N contas e mede quanto
// tempo o servidor fica sem atender. Só contra um anvil local: ver testes/rodar-muitas-contas.sh
import { keccak256, toHex } from '../servidor/node_modules/viem/_esm/index.js';
const N = Number(process.env.N || 50000);
const { db, idDe, gravarEstado } = await import('../servidor/src/db.js');
const { recompensaDoBloco } = await import('../comum/curva.js');
const { preencherHashes } = await import('../servidor/src/minerio.js');
const contas = Array.from({ length: N }, (_, i) => keccak256(toHex('conta ' + i)).slice(0, 42));
const totais = new Map();
let num = 0;
function bloco() {
  db.transaction(() => {
    const n = ++num, rec = recompensaDoBloco(n), pt = BigInt((N * (N + 1)) / 2);
    db.prepare('INSERT INTO blocos (numero, minuto, recompensa, peso_total, mineradores, fechado_em) VALUES (?,?,?,?,?,?)').run(n, n, rec.toString(), Number(pt), N, 1);
    const t = db.prepare('INSERT INTO trab (bloco, cid, peso) VALUES (?,?,?)');
    const c = db.prepare('INSERT INTO contas (conta, total, blocos, primeiro_bloco, ultimo_bloco) VALUES (?,?,1,?,?) ON CONFLICT(conta) DO UPDATE SET total = excluded.total, blocos = blocos + 1, ultimo_bloco = excluded.ultimo_bloco');
    contas.forEach((x, i) => { t.run(n, idDe(x), i + 1); const s = (totais.get(x) || 0n) + (rec * BigInt(i + 1)) / pt; totais.set(x, s); c.run(x, s.toString(), n, n); });
    gravarEstado('ultimo_bloco', n); gravarEstado('ultimo_minuto', n);
  })();
}
bloco(); bloco(); preencherHashes();
await import('../servidor/src/index.js');
const pub = await import('../servidor/src/publicacao.js');
const API = `http://127.0.0.1:${process.env.PORTA}`;
let pior = 0, antes = performance.now();
setInterval(() => { const a = performance.now(); pior = Math.max(pior, a - antes - 20); antes = a; }, 20);
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
async function medir(nome, f) {
  await dormir(60); pior = 0; const t = performance.now(); const r = await f(); const d = performance.now() - t; await dormir(60);
  console.log(`${nome.padEnd(34)} demorou ${String(Math.round(d)).padStart(6)} ms | sem atender ${String(Math.round(pior)).padStart(6)} ms | memória ${Math.round(process.memoryUsage.rss() / 1e6)} MB`);
  return r;
}
const ver = async (u) => { const r = await fetch(API + u); const t = await r.text(); if (!r.ok) throw new Error(u + ' ' + r.status + ' ' + t); return JSON.parse(t); };
await dormir(3000);
const n1 = await medir('registro 1', () => pub.publicarEpoca());
bloco(); preencherHashes();
const n2 = await medir('registro 2', () => pub.publicarEpoca());
await dormir(12000);
await medir('acompanhar (passa a valer)', () => pub.acompanharRegistros());
const alvo = contas[N - 1];
const conta = await medir('conta (primeira vez)', () => ver('/api/conta/' + alvo));
await medir('conta (de novo)', () => ver('/api/conta/' + contas[5]));
const p = await medir('prova', () => ver('/api/prova/' + alvo));
const rk = await medir('ranking', () => ver('/api/ranking?limite=50'));
await medir('ranking (de novo)', () => ver('/api/ranking?limite=50'));
await medir('números', () => ver('/api/numeros'));
await medir('histórico', () => ver('/api/historico'));
await medir('estado', () => ver('/api/estado'));
const { createHash } = await import('node:crypto');
const fs = await import('node:fs');
const reg = JSON.parse(fs.readFileSync(process.env.BANCO.replace(/grao\.db$/, 'registros/ultimo.json'), 'utf8'));
const h = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);
console.log('IGUAL', n1, n2, reg.raiz, 'saldos', h(reg.saldos), 'diário', h(reg.diario), 'prova', h(p), 'ranking', h(rk.map(({ ultimaVez, ...r }) => r)), 'conta', conta.noDestinoPublicado, conta.liberacoes.length);
if (n2 !== 2 || reg.registro !== 2 || p.total !== totais.get(alvo).toString()) { console.log('FALHOU: registro ou prova'); process.exit(1); }
process.exit(0);
