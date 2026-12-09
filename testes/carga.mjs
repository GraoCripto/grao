// Simulador de carga: N pessoas com a página de minerar aberta, em degraus.
// Cada "pessoa" faz o mesmo que o navegador: manda shares a cada 15 s (~1 share a cada 4 s),
// pede /api/estado no começo de cada minuto e a página atualiza saldo e estado a cada 30 s.
// Cada pessoa usa um IP diferente (cabeçalho x-real-ip), como seria de verdade atrás do nginx.
//   API=http://127.0.0.1:3049 node testes/carga.mjs 100,300,600,1000 150
import { createHash } from 'node:crypto';
import { criarHasher, hexParaBytes } from '../comum/hasher.js';

const API = process.env.API || 'http://127.0.0.1:3049';
const degraus = (process.argv[2] || '100,300').split(',').map(Number);
const duracao = Number(process.argv[3] || 150) * 1000;
const endereco = (i) => '0x' + createHash('sha256').update('carga-' + i).digest('hex').slice(0, 40);
const ip = (i) => `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;

let est = await fetch(API + '/api/estado').then((r) => r.json());
const T = est.dificMin; // shares na dificuldade mínima: baratas de gerar, mesmo custo de conferir
let medidas = [];
async function pedir(rota, i, corpo) {
  const t0 = performance.now();
  try {
    const r = await fetch(API + rota, { method: corpo ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-real-ip': ip(i) }, body: corpo ? JSON.stringify(corpo) : undefined });
    const j = await r.json().catch(() => ({}));
    medidas.push({ rota: rota.split('/').slice(0, 3).join('/'), ms: performance.now() - t0, status: r.status, erro: j.erro });
    return j;
  } catch (e) {
    medidas.push({ rota: rota.split('/').slice(0, 3).join('/'), ms: performance.now() - t0, status: 0, erro: e.cause?.code || e.message });
    return null;
  }
}

// desafio do minuto (o simulador acompanha, como o cliente)
let hashers = new Map(), minuto = est.minuto;
setInterval(async () => {
  const e = await fetch(API + '/api/estado').then((r) => r.json()).catch(() => null);
  if (e && e.minuto !== minuto) { minuto = e.minuto; est = e; hashers = new Map(); }
}, 1000);
function shares(i, quantas) {
  let h = hashers.get(i);
  if (!h) { h = { f: criarHasher(hexParaBytes(est.desafio), hexParaBytes(endereco(i))), lo: 0 }; hashers.set(i, h); }
  const r = h.f.buscar(h.lo, 0, quantas * 2 ** T * 3, T); // procura o bastante para achar ~quantas
  h.lo = r.lo;
  return r.achados.slice(0, quantas).map(String);
}

const ativos = new Map(); // i -> timers
function ligar(i) {
  const atraso = Math.random() * 15000;
  const timers = [];
  timers.push(setTimeout(() => {
    const envio = async () => { const n = shares(i, 3 + Math.floor(Math.random() * 3)); if (n.length) await pedir('/api/shares', i, { conta: endereco(i), minuto, t: T, nonces: n }); };
    const pagina = async () => { await pedir(`/api/conta/${endereco(i)}?limite=30`, i); await pedir('/api/estado', i); };
    envio(); pagina();
    timers.push(setInterval(envio, 15000), setInterval(pagina, 30000), setInterval(() => pedir('/api/estado', i), 60000));
  }, atraso));
  ativos.set(i, timers);
}

function resumo(n) {
  const porRota = new Map();
  for (const m of medidas) { if (!porRota.has(m.rota)) porRota.set(m.rota, []); porRota.get(m.rota).push(m); }
  const linhas = [];
  for (const [rota, ms] of porRota) {
    const t = ms.map((m) => m.ms).sort((a, b) => a - b);
    const p = (q) => t[Math.min(t.length - 1, Math.floor(q * t.length))].toFixed(0);
    const ruins = ms.filter((m) => m.status !== 200);
    const motivos = [...new Set(ruins.map((m) => `${m.status}:${m.erro}`))].slice(0, 3).join(' ');
    linhas.push(`   ${rota.padEnd(14)} ${String(ms.length).padStart(6)} pedidos  p50 ${p(0.5).padStart(5)} ms  p95 ${p(0.95).padStart(5)} ms  máx ${p(1).padStart(5)} ms  falhas ${ruins.length}${motivos ? ' (' + motivos + ')' : ''}`);
  }
  const total = medidas.length / (duracao / 1000);
  console.log(`${n} mineradores: ${total.toFixed(1)} pedidos/s`);
  console.log(linhas.join('\n'));
}

for (const n of degraus) {
  for (let i = ativos.size; i < n; i++) ligar(i);
  await new Promise((ok) => setTimeout(ok, 20000)); // todos entram
  medidas = [];
  console.log(`--- degrau ${n} (${new Date().toLocaleTimeString('pt-BR')})`);
  await new Promise((ok) => setTimeout(ok, duracao));
  resumo(n);
}
process.exit(0);
