// "Se eu puser o endereço de outra pessoa, consigo sacar o GRAO dela para a minha carteira?"
// Um ladrão (Z) tenta todos os caminhos contra a vítima (W, e X já ligada a uma carteira). Rede e chaves de teste.
import assert from 'node:assert/strict';
import { createPublicClient, createWalletClient, http, parseAbi } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
import { mensagemVinculo } from '../comum/conferir.js';
const RPC = process.env.RPC_URL, C = process.env.CONTRATO, API = process.env.API;
const chain = { id: 31337, name: 'anvil', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const leitor = createPublicClient({ chain, transport: http(RPC) });
const abi = parseAbi(['function balanceOf(address) view returns (uint256)', 'function sacado(address) view returns (uint256)', 'function sacar(address,uint256,bytes32[])',
  'function transferFrom(address,address,uint256) returns (bool)', 'function permit(address,address,uint256,uint256,uint8,bytes32,bytes32)']);
const k = (h) => privateKeyToAccount('0x' + h.repeat(32));
const W = k('11'), X = k('22'), Q = k('44'), CARTEIRA_X = k('a1');
const LADRAO = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a'); // conta 2 do anvil, com ETH
const z = LADRAO.address.toLowerCase(), w = W.address.toLowerCase(), x = X.address.toLowerCase();
const saldo = (a) => leitor.readContract({ address: C, abi, functionName: 'balanceOf', args: [a] });
const req = (p, b) => fetch(API + p, b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) } : {}).then(async (r) => ({ status: r.status, ...(await r.json()) }));
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
let ok = 0; const caso = (n, c, e) => { assert.ok(c, n + ' — ' + JSON.stringify(e, (a, v) => typeof v === 'bigint' ? String(v) : v)); console.log('ok  ', n); ok++; };
const destino = async (c) => (await req('/api/conta/' + c)).destino;
const cart = createWalletClient({ chain, transport: http(RPC), account: LADRAO });
const tentar = (functionName, args) => leitor.simulateContract({ address: C, abi, functionName, args, account: LADRAO }).then(() => 'PASSOU', (e) => e.shortMessage || 'recusado');
let p; for (let i = 0; i < 60; i++) { p = await req('/api/prova/' + w); if (p.prova) break; await dormir(1000); }
caso('a vítima tem saldo para sacar; o ladrão não tem nada', BigInt(p.total) > 0n && (await saldo(z)) === 0n);

// 1) ligar a conta da vítima à carteira do ladrão
let r = await req('/api/vincular', { conta: w, destino: z });
caso('vínculo sem assinatura: recusado', r.status === 403, r);
r = await req('/api/vincular', { conta: w, destino: z, assinatura: await LADRAO.signMessage({ message: mensagemVinculo(w, z) }) });
caso('vínculo assinado pelo ladrão: recusado', r.status === 403, r);
r = await req('/api/vincular', { conta: w, destino: z, ordem: 1, assinatura: await LADRAO.signMessage({ message: mensagemVinculo(w, z, 1) }) });
caso('vínculo numerado assinado pelo ladrão: recusado', r.status === 403, r);
r = await req('/api/vincular', { conta: w.toUpperCase().replace('0X', '0x'), destino: z, assinatura: await LADRAO.signMessage({ message: mensagemVinculo(w, z) }) });
caso('mesmo truque com o endereço em maiúsculas: recusado', r.status !== 200, r);
caso('a conta da vítima continua mandando para ela mesma', (await destino(w)) === w);

// 2) reaproveitar uma assinatura verdadeira da vítima (as dos vínculos são públicas, no diário)
const legitima = await X.signMessage({ message: mensagemVinculo(x, CARTEIRA_X.address.toLowerCase(), 1) });
r = await req('/api/vincular', { conta: x, destino: CARTEIRA_X.address, ordem: 1, assinatura: legitima });
caso('a dona, com a chave dela, consegue ligar (é o seu caso)', r.status === 200, r);
r = await req('/api/vincular', { conta: x, destino: z, ordem: 2, assinatura: legitima });
caso('assinatura dela com o destino trocado: recusada', r.status === 403, r);
r = await req('/api/vincular', { conta: x, destino: CARTEIRA_X.address, ordem: 1, assinatura: legitima });
caso('repetir a assinatura antiga: recusado', r.status === 409, r);
r = await req('/api/vincular', { conta: w, destino: CARTEIRA_X.address, ordem: 1, assinatura: legitima });
caso('assinatura de uma pessoa usada na conta de outra: recusada', r.status === 403, r);
caso('o destino escolhido pela dona não mudou', (await destino(x)) === CARTEIRA_X.address.toLowerCase());

// 3) direto no contrato, sem passar pelo site
caso('sacar para si com a prova da vítima: o contrato recusa', /PASSOU/.test(await tentar('sacar', [z, BigInt(p.total), p.prova])) === false);
caso('sacar da vítima um valor maior que o dela: recusa', (await tentar('sacar', [w, BigInt(p.total) + 1n, p.prova])) !== 'PASSOU');

// 4) pedir o saque em nome da vítima: funciona, mas o GRAO vai para ELA
r = await req('/api/sacar-sem-taxa', { conta: w, destino: z, para: z });
caso('saque da vítima pedido pelo ladrão (com o destino dele no pedido) é aceito…', r.status === 200, r);
for (let i = 0; i < 40 && (await saldo(w)) === 0n; i++) await dormir(500);
caso('…mas todo o GRAO cai na carteira da vítima e nada no ladrão', (await saldo(w)) === BigInt(p.total) && (await saldo(z)) === 0n);
const pq = await req('/api/prova/' + Q.address.toLowerCase());
await leitor.waitForTransactionReceipt({ hash: await cart.writeContract({ address: C, abi, functionName: 'sacar', args: [Q.address, BigInt(pq.total), pq.prova] }) });
caso('o mesmo direto no contrato: o ladrão paga a taxa e o GRAO vai para a dona', (await saldo(Q.address)) === BigInt(pq.total) && (await saldo(z)) === 0n);

// 5) tirar o GRAO que já está na carteira da vítima
caso('transferir da carteira dela: recusado', (await tentar('transferFrom', [W.address, LADRAO.address, 1n])) !== 'PASSOU');
const prazo = Math.floor(Date.now() / 1000) + 600;
const info = await req('/api/taxas'), s = await req('/api/saldo/' + w);
const permit = await LADRAO.signTypedData({ domain: { name: 'Grão', version: '1', chainId: 31337, verifyingContract: C }, primaryType: 'Permit',
  types: { Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] },
  message: { owner: W.address, spender: info.pagador, value: 1000n, nonce: BigInt(s.nonce), deadline: BigInt(prazo) } });
r = await req('/api/enviar-sem-taxa', { de: w, para: z, valor: '1000', prazo: String(prazo), permit, assinatura: await LADRAO.signMessage({ message: `Grão: enviar 1000 (wei) de GRAO de ${w} para ${z} (vale até ${prazo})` }) });
caso('envio grátis da carteira dela assinado pelo ladrão: recusado', r.status === 403, r);
// 6) mexer no saque automático dela
const q = Math.floor(Date.now() / 1000);
r = await req('/api/saque-auto', { conta: w, ligar: true, quando: q, assinatura: await LADRAO.signMessage({ message: 'x' }) });
caso('ligar o saque automático dela: recusado', r.status === 403, r);
caso('no fim: ladrão com zero GRAO', (await saldo(z)) === 0n);
console.log(`\n${ok} casos ok (tentativa de roubo)`);
