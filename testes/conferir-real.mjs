// A conferência contra os dados REAIS, só de leitura: tem que aprovar o que está no ar e reprovar as
// adulterações. Os registros são lidos do disco (pasta REGISTROS); o resto vem da API e da RPC públicas e
// fica guardado na memória, para os casos seguintes não pedirem tudo de novo.
//   docker run --rm --network host -v $PWD:/w:ro -v $PWD/servidor/dados/registros:/registros:ro -w /w node:20 node testes/conferir-real.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { conferir } from '../comum/conferir.js';
import { OFICIAL } from '../comum/oficial.js';

const API = process.env.API || 'http://127.0.0.1:3040', RPC = process.env.RPC || 'https://base-rpc.publicnode.com';
// GUARDAR=/pasta: guarda as respostas em arquivo, para várias partes rodarem ao mesmo tempo (CASOS=0,1,2…)
const ARQ = process.env.GUARDAR ? process.env.GUARDAR + '/respostas.json' : null;
const antes = ARQ && fs.existsSync(ARQ) ? JSON.parse(fs.readFileSync(ARQ, 'utf8')) : { rpc: [], api: [] };
const real = globalThis.fetch, guardado = new Map(antes.rpc);
let mudarRede = null;
globalThis.fetch = async (u, o) => { // RPC: guarda as respostas (menos blocos sorteados)
  const pedido = JSON.parse(o.body), chave = JSON.stringify([pedido.method, pedido.params]);
  if (!guardado.has(chave)) { const r = await real(u, o); const t = await r.json(); if (t.error) return Response.json(t, { status: r.status }); guardado.set(chave, t.result); }
  return Response.json({ jsonrpc: '2.0', id: pedido.id, result: mudarRede ? mudarRede(pedido, guardado.get(chave)) : guardado.get(chave) });
};
const paginas = new Map(antes.api);
const comApi = (mudar) => async (url) => {
  const c = String(url).slice(API.length), m = c.match(/^\/api\/registros\/(\d+)\.json$/);
  if (m && !fs.existsSync(`/registros/${m[1]}.json`)) return new Response('', { status: 404 });
  if (!m && !paginas.has(c)) { const r = await real(url).catch(() => real(url)); assert.ok(r.ok, `${c}: ${r.status}`); paginas.set(c, await r.text()); }
  let t = m ? fs.readFileSync(`/registros/${m[1]}.json`, 'utf8') : paginas.get(c);
  if (mudar) { const j = JSON.parse(t); t = JSON.stringify(mudar(c, j) ?? j); }
  return new Response(t);
};
const rodar = (mudar) => conferir({ api: API, rpc: RPC, porMinuto: 1e6, buscar: comApi(mudar) });
const so = process.env.CASOS ? process.env.CASOS.split(',').map(Number) : null;
let t0 = Date.now(), n = 0;
if (!so) {
const r = await rodar();
console.log(`${((Date.now() - t0) / 1000).toFixed(0)} s`, JSON.stringify(r.resumo)); for (const p of r.problemas.slice(0, 10)) console.log('problema:', p);
console.log('avisos:', r.avisos.length, r.avisos.filter((a) => !/está proposto/.test(a)));
assert.ok(r.ok, 'os dados reais têm que ser aprovados');
assert.ok(r.registros.every((x) => x.formato === 'v2'));
console.log('ok   dados reais aprovados'); n++;
if (ARQ) fs.writeFileSync(ARQ, JSON.stringify({ rpc: [...guardado], api: [...paginas] }));
if (process.env.SO_REAL) process.exit(0);
}

const de = (n) => `/api/registros/${n}.json`;
const casos = {
  'servidor esconde o contrato certo': [(c, j) => { if (c === '/api/estado') j.contrato = '0x' + '1'.repeat(40); }, /o servidor diz que o contrato/],
  'servidor informa outro bloco inicial (não muda nada)': [(c, j) => { if (c === '/api/estado') j.desdeBloco = '99999999'; }, null],
  'servidor esconde a queda da dificuldade': [(c, j) => { if (c === '/api/estado') j.dificQuedaDesde = null; }, /minuto da queda rápida/],
  'registro 1 sem diário': [(c, j) => { if (c === de(1)) delete j.diario; }, /registro 1: tem o diário/],
  'segundo começo no registro 200': [(c, j) => { if (c === de(200)) j.diario.unshift({ t: 'inicio', registro: 199, blocosPublicados: 0, recicladoDistribuido: '0', contas: [], destinos: [], mudancas: [] }); }, /registro 200: o diário começa uma vez só/],
  'vínculo sem assinatura': [(c, j) => { for (const l of j.diario || []) if (l.t === 'vinculo') l.assinatura = null; }, /assinatura da própria identidade/],
  'reciclado escondido': [(c, j) => { if (j.diario) j.diario = j.diario.filter((l) => l.t !== 'reciclado'); }, /reciclado dos pagamentos/],
  'desafio trocado na lista': [(c, j) => { if (c.startsWith('/api/desafios')) j.lista[5].desafio = '0x' + '0'.repeat(64); }, /não é o da lista pública/],
  'desafio fora da lista': [(c, j) => { if (c.startsWith('/api/desafios')) j.lista.splice(5, 1); }, /não está na lista pública/],
  'bloco da Base inventado': [(c, j) => { if (c.startsWith('/api/desafios')) for (const x of j.lista) if (x.hashBase) x.hashBase = '0x' + 'ab'.repeat(32); }, /o hash do bloco .* da Base na rede/],
  'bloco da Base escolhido (o anterior ao certo)': [(c, j) => { if (c.startsWith('/api/desafios')) for (const x of j.lista) if (x.blocoBase) x.blocoBase -= 30; }, /não é o último antes do minuto/],
  'tudo marcado como reserva': [(c, j) => { if (c.startsWith('/api/desafios')) for (const x of j.lista) x.origem = 'reserva'; }, /mais do que o aceitável/],
};
for (const [i, [nome, [mudar, texto]]] of Object.entries(casos).entries()) {
  if (so && !so.includes(i)) continue;
  t0 = Date.now();
  const x = await rodar(mudar);
  if (texto) assert.ok(!x.ok && x.problemas.some((p) => texto.test(p)), `${nome}: ${x.problemas.slice(0, 3).join(' | ') || 'aprovou'}`);
  else assert.ok(x.ok, x.problemas[0]);
  console.log(`ok   ${nome}: ${texto ? 'reprovado' : 'aprovado'} (${((Date.now() - t0) / 1000).toFixed(0)} s)`); n++;
}
console.log(`\n${n} casos ok ✓`);
