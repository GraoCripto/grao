// Queda rápida da dificuldade de ponta a ponta, num anvil local: servidor de verdade (pela API), shares de
// verdade, blocos fechados, registro no contrato e a conferência inteira (comum/conferir.js) por cima.
// O relógio do processo é adiantado minuto a minuto. Ver testes/rodar-queda.sh
import assert from 'node:assert/strict';
const relogio = Date.now; let adianta = 0;
Date.now = () => relogio() + adianta;
await import('../servidor/src/index.js');
const { fecharMinutos } = await import('../servidor/src/minerio.js');
const { config } = await import('../servidor/src/config.js');
const pub = await import('../servidor/src/publicacao.js');
const { conferir } = await import('../comum/conferir.js');
const { criarHasher } = await import('../comum/hasher.js');
const API = `http://127.0.0.1:${config.porta}`, LIGADA = config.quedaDesde !== null;
const A = '0xa' + '1'.repeat(39), B = '0xb' + '2'.repeat(39);
const bytes = (h) => Buffer.from(h.slice(2), 'hex');
const j = (p, b) => fetch(API + p, b && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
let vazios = 0; const ts = [];
async function minuto(maquinas) { // [[conta, hashes]]
  const alvo = config.inicio + (Math.floor((Date.now() / 1000 - config.inicio) / 60) + 1) * 60 + 5;
  adianta += alvo * 1000 - Date.now();
  fecharMinutos();
  let algum = false;
  for (const [conta, hashes] of maquinas) {
    const e = await j(`/api/estado?conta=${conta}`);
    const ns = criarHasher(bytes(e.desafio), bytes(conta)).buscar(0, 0, hashes, e.t).achados.map(String);
    for (let i = 0; i < ns.length; i += 64) { const r = await j('/api/shares', { conta, minuto: e.minuto, t: e.t, nonces: ns.slice(i, i + 64) }); assert.ok(!r.erro && r.recusados === 0, JSON.stringify(r)); }
    if (ns.length) algum = true;
    if (conta === A) ts.push(e.t);
  }
  if (!algum && maquinas.length) vazios++;
}
const RAPIDA = 400_000, LENTA = 2_300;
for (let i = 0; i < 20; i++) await minuto([[A, RAPIDA]]);
assert.equal(vazios, 0);
for (let i = 0; i < 40; i++) await minuto([[A, LENTA]]);
const naQueda = vazios;
for (let i = 0; i < 8; i++) await minuto([[A, LENTA], [B, RAPIDA]]);
for (let i = 0; i < 5; i++) await minuto([]);
for (let i = 0; i < 12; i++) await minuto([[A, RAPIDA], [B, RAPIDA]]);
await minuto([]);
console.log(`regra ${LIGADA ? 'nova a partir do minuto ' + config.quedaDesde : 'antiga'}: ${naQueda} minutos vazios nos 40 depois da queda; dificuldade: ${ts.join(' ')}`);
if (LIGADA) assert.ok(naQueda <= 8); else assert.ok(naQueda >= 12);
// o relógio do contrato avança junto (ele recusa mais blocos do que minutos desde o início)
for (const [method, params] of [['evm_increaseTime', [Math.ceil(adianta / 1000)]], ['evm_mine', []]]) await fetch(process.env.RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
assert.equal(await pub.publicarEpoca(), 1);

let c = await conferir({ api: API, rpc: process.env.RPC_URL, referencia: { contrato: process.env.CONTRATO, desdeBloco: 0n } });
console.log(`conferência: ok=${c.ok}, ${c.resumo.blocos} blocos, ${c.resumo.blocosComTrabalho} conferidos share por share`, c.problemas.slice(0, 3));
assert.ok(c.ok && c.resumo.blocosComTrabalho === c.resumo.blocos);
if (LIGADA) { // servidor que esconde ou troca o minuto de início é pego (quando isso muda a dificuldade de algum bloco)
  const real = globalThis.fetch;
  for (const falso of [null, config.quedaDesde + 30]) {
    globalThis.fetch = async (u, o) => { const r = await real(u, o); if (!String(u).includes('/api/estado')) return r; return new Response(JSON.stringify({ ...(await r.json()), dificQuedaDesde: falso }), { headers: { 'content-type': 'application/json' } }); };
    c = await conferir({ api: API, rpc: process.env.RPC_URL, referencia: { contrato: process.env.CONTRATO, desdeBloco: 0n } });
    assert.ok(!c.ok && c.problemas.some((p) => p.includes('o histórico dá t=')), `início falso ${falso} deveria ser pego`);
  }
  globalThis.fetch = real;
  console.log('conferência: início falso (escondido ou trocado) é pego');
}
console.log('queda-servidor: tudo ok');
process.exit(0);
