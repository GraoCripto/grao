// Taxa grátis (saque e envio sem taxa) pela API, contra o anvil local. Nada de GRAO ou ETH reais.
import assert from 'node:assert/strict';
import { createPublicClient, http, parseAbi } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';

const RPC = process.env.RPC_URL, C = process.env.CONTRATO, API = process.env.API;
const chain = { id: 31337, name: 'anvil', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const leitor = createPublicClient({ chain, transport: http(RPC) });
const abi = parseAbi(['function balanceOf(address) view returns (uint256)', 'function sacado(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)']);
const ler = (f, ...a) => leitor.readContract({ address: C, abi, functionName: f, args: a });
const W = privateKeyToAccount('0x' + '11'.repeat(32)), X = privateKeyToAccount('0x' + '22'.repeat(32)), Z = privateKeyToAccount('0x' + '33'.repeat(32));
const Y = '0x' + 'ab'.repeat(20);
const get = (p) => fetch(API + p).then(async (r) => ({ status: r.status, ...(await r.json()) }));
const post = (p, b) => fetch(API + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra ? ' — ' + JSON.stringify(extra, (k, v) => typeof v === 'bigint' ? v.toString() : v) : '')); console.log('ok  ', nome); ok++; };
async function confirmar(tx) {
  for (let i = 0; i < 40; i++) { const s = await get('/api/taxas/tx/' + tx); if (s.estado !== 'enviada') return s.estado; await dormir(700); }
  return 'demorou';
}
const tipos = { Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] };
async function assinar(quem, { de = quem.address, para, valor, prazo, nonce, spender, paraNaMensagem, valorNaMensagem }) {
  const info = await get('/api/taxas');
  const s = await get('/api/saldo/' + de.toLowerCase());
  prazo ??= Math.floor(Date.now() / 1000) + 600;
  const permit = await quem.signTypedData({ domain: { name: 'Grão', version: '1', chainId: 31337, verifyingContract: C }, types: tipos, primaryType: 'Permit',
    message: { owner: de, spender: spender || info.pagador, value: BigInt(valor), nonce: BigInt(nonce ?? s.nonce), deadline: BigInt(prazo) } });
  const assinatura = await quem.signMessage({ message: `Grão: enviar ${valorNaMensagem ?? valor} (wei) de GRAO de ${de.toLowerCase()} para ${(paraNaMensagem || para).toLowerCase()} (vale até ${prazo})` });
  return { de: de.toLowerCase(), para, valor: String(valor), prazo: String(prazo), permit, assinatura };
}

// espera o registro 1 valer
for (let i = 0; i < 60; i++) { const p = await get('/api/prova/' + X.address.toLowerCase()); if (p.prova) break; await dormir(1000); }
const info = await get('/api/taxas?conta=' + X.address);
caso('taxa grátis ligada, com o pagador e os limites', info.ativo && /^0x[0-9a-f]{40}$/.test(info.pagador) && info.enviosPorDia === 3, info);
const ethPagador0 = await leitor.getBalance({ address: info.pagador });

// ---- saque
caso('X não tem ETH nenhum', (await leitor.getBalance({ address: X.address })) === 0n);
let r = await post('/api/sacar-sem-taxa', { conta: X.address });
caso('saque sem taxa aceito', r.status === 200 && r.tx, r);
caso('saque confirmado na rede', (await confirmar(r.tx)) === 'ok');
const graoX = await ler('balanceOf', X.address);
caso('o GRAO foi para X, que continua sem ETH', graoX > 0n && graoX === BigInt(r.valor) && (await leitor.getBalance({ address: X.address })) === 0n, { graoX, r });
caso('quem pagou foi a chave de taxas', (await leitor.getBalance({ address: info.pagador })) < ethPagador0);
r = await post('/api/sacar-sem-taxa', { conta: X.address });
caso('saque repetido é recusado (nada novo)', r.status === 400 && /nada novo/.test(r.erro), r);
r = await post('/api/sacar-sem-taxa', { conta: Y });
caso('conta sem GRAO no registro é recusada', r.status === 400, r);
r = await post('/api/sacar-sem-taxa', { conta: 'abc' });
caso('endereço inválido é recusado', r.status === 400, r);

// ---- envio
const V = 10n ** 18n * 100n;
r = await post('/api/enviar-sem-taxa', await assinar(X, { para: Y, valor: V }));
caso('envio sem taxa aceito', r.status === 200 && r.tx && r.txAutorizacao, r);
caso('envio confirmado', (await confirmar(r.tx)) === 'ok');
caso('Y recebeu 100 GRAO e X ficou com o resto, ainda sem ETH', (await ler('balanceOf', Y)) === V && (await ler('balanceOf', X.address)) === graoX - V && (await leitor.getBalance({ address: X.address })) === 0n);
caso('não sobrou autorização nenhuma para a chave de taxas', (await ler('allowance', X.address, info.pagador)) === 0n);

const corpo = await assinar(X, { para: Y, valor: V });
r = await post('/api/enviar-sem-taxa', { ...corpo, para: '0x' + 'cd'.repeat(20) });
caso('trocar o destino depois de assinado é recusado', r.status === 403, r);
r = await post('/api/enviar-sem-taxa', { ...corpo, valor: String(V * 2n) });
caso('trocar o valor depois de assinado é recusado', r.status === 403, r);
r = await post('/api/enviar-sem-taxa', await assinar(Z, { de: X.address, para: Y, valor: V }));
caso('assinatura de outra chave em nome de X é recusada', r.status === 403, r);
r = await post('/api/enviar-sem-taxa', await assinar(X, { para: Y, valor: V, spender: Z.address }));
caso('permit para outro gastador é recusado', r.status === 403, r);
r = await post('/api/enviar-sem-taxa', await assinar(X, { para: Y, valor: V, prazo: Math.floor(Date.now() / 1000) - 5 }));
caso('assinatura vencida é recusada', r.status === 400, r);
r = await post('/api/enviar-sem-taxa', await assinar(X, { para: Y, valor: V, prazo: Math.floor(Date.now() / 1000) + 7200 }));
caso('prazo longo demais é recusado', r.status === 400, r);
r = await post('/api/enviar-sem-taxa', await assinar(X, { para: Y, valor: graoX * 2n }));
caso('valor maior que o saldo é recusado', r.status === 400 && /insuficiente/.test(r.erro), r);
r = await post('/api/enviar-sem-taxa', await assinar(X, { para: C, valor: V }));
caso('mandar para o próprio contrato é recusado', r.status === 400, r);
// o pedido já usado não vale de novo (o número do permit muda)
const usado = await assinar(X, { para: Y, valor: 1n });
r = await post('/api/enviar-sem-taxa', usado);
caso('segundo envio aceito', r.status === 200 && (await confirmar(r.tx)) === 'ok', r);
r = await post('/api/enviar-sem-taxa', usado);
caso('repetir o mesmo pedido assinado é recusado', r.status === 403, r);
r = await post('/api/enviar-sem-taxa', await assinar(X, { para: Y, valor: 1n }));
caso('terceiro envio aceito', r.status === 200 && (await confirmar(r.tx)) === 'ok', r);
r = await post('/api/enviar-sem-taxa', await assinar(X, { para: Y, valor: 1n }));
caso('o 4º envio do dia passa do limite (3 neste teste)', r.status === 429 && /limite/.test(r.erro), r);
const depois = await get('/api/taxas?conta=' + X.address);
caso('a situação mostra 3 envios e 1 saque hoje', depois.enviosHoje === 3 && depois.saquesHoje === 1, depois);
// pedidos ao mesmo tempo (um envio e um saque de contas diferentes): a fila mantém a ordem dos nonces do pagador
const Q = privateKeyToAccount('0x' + '44'.repeat(32));
r = await post('/api/sacar-sem-taxa', { conta: W.address });
caso('saque de W', r.status === 200 && (await confirmar(r.tx)) === 'ok', r);
const graoW = await ler('balanceOf', W.address);
const [a, b] = await Promise.all([post('/api/enviar-sem-taxa', await assinar(W, { para: Y, valor: 5n })), post('/api/sacar-sem-taxa', { conta: Q.address })]);
caso('envio de W e saque de Q ao mesmo tempo: os dois passam', a.status === 200 && b.status === 200 && (await confirmar(a.tx)) === 'ok' && (await confirmar(b.tx)) === 'ok', { a, b });
caso('saldos de W e Q batem', (await ler('balanceOf', W.address)) === graoW - 5n && (await ler('balanceOf', Q.address)) === BigInt(b.valor));

// ---- envio que falha depois da autorização: ela não pode ficar aberta
const naRede = (method, params) => leitor.request({ method, params });
const { createWalletClient } = await import('../servidor/node_modules/viem/_esm/index.js');
await naRede('anvil_setBalance', [W.address, '0x' + (10n ** 18n).toString(16)]);
const doW = createWalletClient({ chain, transport: http(RPC), account: W });
const comCancela = async (valor) => {
  const n = BigInt((await get('/api/saldo/' + W.address.toLowerCase())).nonce), base = await assinar(W, { para: Y, valor }), prazo = Number(base.prazo) + 3600;
  const zero = (spender, value) => W.signTypedData({ domain: { name: 'Grão', version: '1', chainId: 31337, verifyingContract: C }, types: tipos, primaryType: 'Permit', message: { owner: W.address, spender, value, nonce: n + 1n, deadline: BigInt(prazo) } });
  return { corpo: { ...base, cancela: { prazo: String(prazo), permit: await zero(info.pagador, 0n) } }, prazo, zero };
};
{
  const x = await comCancela(7n);
  r = await post('/api/enviar-sem-taxa', { ...x.corpo, cancela: { prazo: String(x.prazo), permit: await x.zero(info.pagador, 9n) } });
  caso('cancelamento que não é de valor zero é recusado', r.status === 403, r);
  r = await post('/api/enviar-sem-taxa', x.corpo);
  caso('envio com o cancelamento junto: passa e não sobra autorização', r.status === 200 && (await confirmar(r.tx)) === 'ok' && (await ler('allowance', W.address, info.pagador)) === 0n, r);
}
{
  const tudo = await ler('balanceOf', W.address), x = await comCancela(tudo);
  // o GRAO sai da carteira de W entre a autorização e o envio
  let sobrou = false;
  const espiar = (async () => {
    while ((await ler('allowance', W.address, info.pagador)) === 0n) await dormir(30);
    sobrou = true;
    await doW.writeContract({ address: C, abi: parseAbi(['function transfer(address,uint256) returns (bool)']), functionName: 'transfer', args: [X.address, tudo], gas: 100_000n, maxPriorityFeePerGas: 50n * 10n ** 9n, maxFeePerGas: 100n * 10n ** 9n });
  })();
  r = await post('/api/enviar-sem-taxa', x.corpo); await espiar;
  const fim = r.tx ? await confirmar(r.tx) : 'recusado';
  caso('o envio falhou com a autorização já dada', sobrou && fim === 'falhou', { r, fim });
  let resta = 1n; for (let i = 0; i < 40 && resta > 0n; i++) { await dormir(500); resta = await ler('allowance', W.address, info.pagador); }
  caso('a autorização que sobrou foi zerada sozinha', resta === 0n, { resta });
}
console.log(`\n${ok} casos ok (API da taxa grátis)`);
