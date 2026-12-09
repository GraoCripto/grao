// Desafio com bloco da Base (regra nova), contra o anvil e o servidor de testes/rodar-desafio.sh.
import assert from 'node:assert/strict';
import { createPublicClient, http } from '../servidor/node_modules/viem/_esm/index.js';
import { sha256 } from '../servidor/node_modules/@noble/hashes/sha256.js';
import { criarHasher } from '../comum/hasher.js';

const API = process.env.API, RPC = process.env.RPC_URL, SEG = process.env.SEGREDO_DESAFIO, DESDE = Number(process.env.DESDE), INICIO = Number(process.env.INICIO);
const fase = process.env.FASE;
const leitor = createPublicClient({ transport: http(RPC) });
const get = (p) => fetch(API + p).then((r) => r.json());
const post = (p, b) => fetch(API + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
const hex = (u8) => '0x' + Buffer.from(u8).toString('hex');
let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra ? ' — ' + JSON.stringify(extra) : '')); console.log('ok  ', nome); ok++; };
const conta = '0x' + '5a'.repeat(20);
async function minerar(e) {
  const ns = criarHasher(Buffer.from(e.desafio.slice(2), 'hex'), Buffer.from(conta.slice(2), 'hex')).buscar(0, 0, 200_000, e.t).achados.slice(0, 20).map(String);
  return post('/api/shares', { conta, minuto: e.minuto, t: e.t, nonces: ns });
}

if (fase === 'base') {
  let e = await get('/api/estado?conta=' + conta);
  caso('as regras aparecem no /api/estado', e.regras.toleranciaS === 10 && e.regras.pedidosPorMinutoPorIp === 120 && e.regras.sharesPorMinutoPorEndereco === 5000 && e.regras.noncesPorPedido === 64, e.regras);
  caso('a regra do desafio e o resumo do segredo são públicos', e.regras.desafio.tipo === 'base' && e.regras.desafio.compromissoDoSegredo === hex(sha256(new TextEncoder().encode(SEG))), e.regras.desafio);
  caso('antes do minuto marcado, continua o desafio antigo', e.minuto < DESDE, e.minuto);
  while ((e = await get('/api/estado?conta=' + conta)).minuto < DESDE + 1) await dormir(1000);
  await dormir(2000);
  const { lista } = await get(`/api/desafios?de=${DESDE}&ate=${DESDE + 1}`);
  caso('os dois primeiros minutos da regra nova usaram bloco da Base', lista.length === 2 && lista.every((x) => x.origem === 'base'), lista);
  for (const x of lista) {
    const alvo = INICIO + x.minuto * 60 - 12;
    const b = await leitor.getBlock({ blockNumber: BigInt(x.blocoBase) });
    const prox = await leitor.getBlock({ blockNumber: BigInt(x.blocoBase) + 1n });
    caso(`minuto ${x.minuto}: o bloco é o último com horário <= início − 12 s`, b.hash === x.hashBase && Number(b.timestamp) <= alvo && Number(prox.timestamp) > alvo, { alvo, b: Number(b.timestamp), prox: Number(prox.timestamp) });
    const refeito = hex(sha256(new TextEncoder().encode(`${SEG}|GRAO|${x.minuto}|${x.hashBase}`)));
    caso(`minuto ${x.minuto}: com o segredo revelado, qualquer um refaz o desafio`, refeito === x.desafio);
  }
  caso('o /api/estado entrega o desafio da regra nova', e.desafio === lista.find((x) => x.minuto === e.minuto).desafio);
  const r = await minerar(e);
  caso('shares no desafio novo são aceitas', r.aceitos > 0 && !r.erro, r);
  // espera o bloco desse minuto fechar e confere que o explorador guarda o desafio novo
  while ((await get('/api/estado')).minuto < e.minuto + 1) await dormir(1000);
  await dormir(12_000);
  const bl = await get('/api/blocos?limite=1');
  caso('o bloco fechado guarda o desafio novo', bl[0].minuto === e.minuto && bl[0].desafio === e.desafio, bl[0]);
  console.log(`\n${ok} casos ok (desafio com bloco da Base)`);
} else {
  // rede fora do ar: o minuto seguinte usa a reserva, marcada em público, e a mineração continua
  let e = await get('/api/estado');
  const m = e.minuto + 1;
  while ((e = await get('/api/estado?conta=' + conta)).minuto < m) await dormir(1000);
  const { lista } = await get(`/api/desafios?de=${m}&ate=${m}`);
  caso('sem a rede, o minuto fica marcado como reserva', lista.length === 1 && lista[0].origem === 'reserva' && lista[0].desafio === e.desafio, lista);
  const r = await minerar(e);
  caso('e a mineração continua', r.aceitos > 0 && !r.erro, r);
  console.log(`\n${ok} casos ok (reserva)`);
}
