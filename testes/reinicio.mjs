// Reiniciar o servidor não perde o trabalho do minuto aberto (SIGTERM e kill -9), e um erro ao gravar o
// bloco não joga o trabalho fora. Sem rede nenhuma. Rodar: ver testes/rodar-reinicio.sh
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import Database from '../servidor/node_modules/better-sqlite3/lib/index.js';
import { criarHasher } from '../comum/hasher.js';

const PORTA = process.env.PORTA, API = `http://127.0.0.1:${PORTA}`, BANCO = process.env.BANCO;
const INICIO = Math.floor(Date.now() / 60000) * 60 - 3600;
fs.rmSync(BANCO, { force: true });
let adianta = INICIO + 3600 + 10 - Date.now() / 1000, servidor = null, registro = ''; // começa no segundo 10 do minuto 60
let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); console.log('ok  ', nome); ok++; };
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const j = (p, b) => fetch(API + p, b && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
async function ligar() {
  servidor = spawn('node', ['--input-type=module', '-e', `const r = Date.now, d = ${Math.round(adianta * 1000)}; Date.now = () => r() + d; await import('/w/servidor/src/index.js');`],
    { env: { ...process.env, INICIO: String(INICIO), SEGREDO: 'teste-reinicio', DIFIC_MIN: '8', MERCADO: 'desligado', LIMITE_POR_MINUTO: '1000000' }, stdio: ['ignore', 'pipe', 'pipe'] });
  servidor.stdout.on('data', (d) => { registro += d; }); servidor.stderr.on('data', (d) => { registro += d; });
  for (let i = 0; i < 100; i++) { if (await j('/api/estado').catch(() => null)) return; await dormir(100); }
  throw new Error('não ligou: ' + registro);
}
const parar = (sinal) => new Promise((r) => { servidor.once('exit', r); servidor.kill(sinal); });
const mandadas = new Map(); // minuto -> Map(conta -> Set de nonces)
async function minerar(conta, de) {
  const e = await j('/api/estado?conta=' + conta);
  const ns = criarHasher(Buffer.from(e.desafio.slice(2), 'hex'), Buffer.from(conta.slice(2), 'hex')).buscar(0, de, 6000, e.t).achados.map(String).slice(0, 64);
  const r = await j('/api/shares', { conta, minuto: e.minuto, nonces: ns });
  assert.equal(r.aceitos, ns.length); assert.ok(ns.length > 3);
  if (!mandadas.has(e.minuto)) mandadas.set(e.minuto, new Map());
  const m = mandadas.get(e.minuto); if (!m.has(conta)) m.set(conta, new Set());
  ns.forEach((n) => m.get(conta).add(n));
  return { minuto: e.minuto, ns, resposta: r };
}
const A = '0xa' + '1'.repeat(39), B = '0xb' + '2'.repeat(39);
const ler = (sql, ...a) => { const d = new Database(BANCO, { readonly: true }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
function conferirBloco(minuto) {
  const [b] = ler('SELECT * FROM blocos WHERE minuto = ?', minuto);
  if (!b) return null;
  const linhas = ler('SELECT i.conta, s.nonces FROM shares s JOIN ids i ON i.id = s.cid WHERE s.bloco = ?', b.numero);
  const esperado = mandadas.get(minuto);
  return linhas.length === esperado.size && linhas.every((l) => {
    const n = new Set(); for (let i = 0; i < l.nonces.length; i += 8) n.add(String(l.nonces.readBigUInt64BE(i)));
    return n.size === esperado.get(l.conta).size && [...n].every((x) => esperado.get(l.conta).has(x));
  });
}

await ligar();
// 1) SIGTERM no meio do minuto; o trabalho de depois do reinício soma com o de antes
let m = await minerar(A, 0); await minerar(B, 0);
await parar('SIGTERM');
await ligar();
const depois = await j('/api/shares', { conta: A, minuto: m.minuto, nonces: m.ns });
caso('depois do reinício a mesma share não vale duas vezes', depois.aceitos === 0 && depois.recusados === m.ns.length, depois);
await minerar(A, 100000);
adianta += 60; await parar('SIGKILL'); await ligar(); await dormir(2600);
caso('SIGTERM e kill -9 no mesmo minuto: o bloco tem todas as shares, de antes e de depois', conferirBloco(m.minuto) === true, registro.slice(-500));
caso('a cópia é apagada quando o bloco fecha', ler('SELECT COUNT(*) n FROM shares_abertas WHERE minuto <= ?', m.minuto)[0].n === 0);

// 2) servidor fora do ar por vários minutos: o minuto que estava aberto ainda vira bloco
m = await minerar(B, 0); await parar('SIGKILL'); adianta += 300; await ligar(); await dormir(2600);
caso('fora do ar por 5 minutos: o trabalho de antes entra no bloco', conferirBloco(m.minuto) === true);

// 3) erro ao gravar o bloco: tenta de novo e não perde o trabalho
m = await minerar(A, 0);
{ const d = new Database(BANCO); d.exec("CREATE TRIGGER falha BEFORE INSERT ON blocos BEGIN SELECT RAISE(ABORT, 'disco com defeito (simulado)'); END"); d.close(); }
await parar('SIGTERM'); adianta += 60; await ligar(); await dormir(4600);
caso('erro ao gravar: avisa e não cria bloco pela metade', conferirBloco(m.minuto) === null && /erro ao fechar o minuto/.test(registro));
await minerar(B, 0);
{ const d = new Database(BANCO); d.exec('DROP TRIGGER falha'); d.close(); }
await dormir(2600);
caso('passado o erro, o minuto fecha com todo o trabalho', conferirBloco(m.minuto) === true);

// 4) cópia adulterada: share que não confere não entra
m = await minerar(A, 0); await parar('SIGTERM');
{ const d = new Database(BANCO); d.prepare('INSERT INTO shares_abertas (minuto, conta, t, nonces) VALUES (?, ?, 40, ?)').run(m.minuto, B, Buffer.alloc(16, 7)); d.close(); }
adianta += 60; await ligar(); await dormir(2600);
caso('share que não confere na cópia fica de fora', conferirBloco(m.minuto) === true);
const nums = ler('SELECT numero, minuto FROM blocos ORDER BY numero');
caso('blocos em ordem, um por minuto, sem repetir', nums.every((b, i) => b.numero === i + 1 && (!i || b.minuto > nums[i - 1].minuto)), nums);
await parar('SIGTERM');
console.log(`\n${ok} casos ok`);
