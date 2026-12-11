// Saque automático pela API, contra o anvil local (testes/rodar-saque-auto.sh). FASE=1: ligar/desligar
// e recusas; FASE=2: depois do registro 2 valer, confere quem recebeu sozinho. Nada de GRAO ou ETH reais.
import assert from 'node:assert/strict';
import { createPublicClient, http, parseAbi } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';

const RPC = process.env.RPC_URL, C = process.env.CONTRATO, API = process.env.API, FASE = process.env.FASE;
const MIN = 5000n * 10n ** 18n;
const chain = { id: 31337, name: 'anvil', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const leitor = createPublicClient({ chain, transport: http(RPC) });
const abi = parseAbi(['function balanceOf(address) view returns (uint256)', 'function sacado(address) view returns (uint256)']);
const ler = (f, a) => leitor.readContract({ address: C, abi, functionName: f, args: [a] });
const k = (h) => privateKeyToAccount('0x' + h.repeat(32));
const [W, X, Q, R, S, Z] = [k('11'), k('22'), k('44'), k('55'), k('66'), k('33')];
const get = (p) => fetch(API + p).then(async (r) => ({ status: r.status, ...(await r.json()) }));
const post = (p, b) => fetch(API + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra ? ' — ' + JSON.stringify(extra, (k2, v) => typeof v === 'bigint' ? v.toString() : v) : '')); console.log('ok  ', nome); ok++; };
const msg = (conta, ligar, quando) => `Grão: ${ligar ? 'ligar' : 'desligar'} o saque automático de ${conta.toLowerCase()} (pedido ${quando})`;
async function pedido(quem, ligar, { conta = quem.address, quando = Math.floor(Date.now() / 1000), msgLigar = ligar } = {}) {
  return { conta, ligar, quando, assinatura: await quem.signMessage({ message: msg(conta, msgLigar, quando) }) };
}

if (FASE === '1') {
  for (let i = 0; i < 90; i++) { const p = await get('/api/prova/' + X.address.toLowerCase()); if (p.prova) break; await dormir(1000); }
  let s = await get('/api/saque-auto/' + X.address);
  caso('situação: desligado, mínimo de 5.000 GRAO (neste teste)', s.ativo && !s.ligado && s.minimo === MIN.toString(), s);
  let r = await post('/api/saque-auto', await pedido(Z, true, { conta: X.address }));
  caso('assinatura de outra carteira é recusada', r.status === 403, r);
  r = await post('/api/saque-auto', await pedido(X, true, { quando: Math.floor(Date.now() / 1000) - 700 }));
  caso('assinatura vencida é recusada', r.status === 400, r);
  r = await post('/api/saque-auto', await pedido(X, true, { msgLigar: false }));
  caso('assinou "desligar" e pediu "ligar": recusado', r.status === 403, r);
  r = await post('/api/saque-auto', { ...(await pedido(X, true)), ligar: 'sim' });
  caso('pedido malformado é recusado', r.status === 400, r);
  const bom = await pedido(X, true);
  r = await post('/api/saque-auto', bom);
  caso('X liga o saque automático', r.status === 200 && r.ligado === true, r);
  r = await post('/api/saque-auto', bom);
  caso('repetir o mesmo pedido assinado é recusado', r.status === 409, r);
  caso('a situação de X mostra ligado', (await get('/api/saque-auto/' + X.address.toLowerCase())).ligado === true);
  const t0 = Math.floor(Date.now() / 1000);
  r = await post('/api/saque-auto', await pedido(W, true, { quando: t0 }));
  caso('W liga', r.status === 200 && r.ligado, r);
  r = await post('/api/saque-auto', await pedido(W, false, { quando: t0 + 1 }));
  caso('W desliga', r.status === 200 && r.ligado === false, r);
  r = await post('/api/saque-auto', await pedido(R, true));
  caso('R liga (vai ficar abaixo do mínimo)', r.status === 200 && r.ligado, r);
  caso('nada sacado ainda: o registro 1 dá menos que o mínimo para todos', (await ler('sacado', X.address)) === 0n && (await ler('sacado', R.address)) === 0n);
} else {
  let x = 0n;
  for (let i = 0; i < 300 && x === 0n; i++) { x = await ler('sacado', X.address); if (x === 0n) await dormir(1000); }
  const p = await get('/api/prova/' + X.address.toLowerCase());
  caso('registro 2 valeu e X recebeu sozinho tudo o que estava liberado', p.epoca === 2 && x === BigInt(p.total) && (await ler('balanceOf', X.address)) === x, { p, x });
  caso('X continua sem ETH (o Grão pagou a taxa)', (await leitor.getBalance({ address: X.address })) === 0n);
  const pq = await get('/api/prova/' + Q.address.toLowerCase());
  caso('Q (ligado pela tela) também recebeu sozinho', (await ler('sacado', Q.address)) === BigInt(pq.total), pq);
  await dormir(3000);
  const pr = await get('/api/prova/' + R.address.toLowerCase());
  caso('R ligado mas abaixo do mínimo: nada sacado', BigInt(pr.total) < MIN && (await ler('sacado', R.address)) === 0n, pr);
  caso('W desligou: nada sacado', (await ler('sacado', W.address)) === 0n);
  caso('S nunca ligou: nada sacado', (await ler('sacado', S.address)) === 0n);
  const tx = await get('/api/taxas?conta=' + X.address);
  caso('o saque automático não gastou os saques manuais do dia', tx.saquesHoje === 0, tx);
  const r = await post('/api/sacar-sem-taxa', { conta: R.address });
  caso('o saque manual de R (abaixo do mínimo) continua funcionando', r.status === 200 && r.tx, r);
  const m = await post('/api/sacar-sem-taxa', { conta: X.address });
  caso('saque manual de X depois do automático: nada novo', m.status === 400 && /nada novo/.test(m.erro), m);
}
console.log(`\n${ok} casos ok (saque automático, fase ${FASE})`);
