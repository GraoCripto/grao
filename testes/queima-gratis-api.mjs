// Pagamento sem MetaMask (queima assinada no navegador, taxa paga pelo Grão): caminho feliz e tentativas de fraude.
// Tudo numa blockchain local (anvil), com chaves de teste.
import assert from 'node:assert/strict';
import { createPublicClient, http, parseAbi, encodeFunctionData, keccak256 } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
import { dadosDaQueima, refDaFazenda } from '../comum/fazenda.js';
const API = process.env.API, C = process.env.CONTRATO, ZERO = '0x' + '0'.repeat(40);
const chain = { id: 31337, name: 'anvil', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [process.env.RPC_URL] } } };
const rede = createPublicClient({ chain, transport: http(process.env.RPC_URL), pollingInterval: 300 });
const G2 = privateKeyToAccount('0x' + '78'.repeat(32)), POBRE = privateKeyToAccount('0x' + '79'.repeat(32));
const TAXAS = privateKeyToAccount('0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e').address;
const abi = parseAbi(['function balanceOf(address) view returns (uint256)', 'function totalSupply() view returns (uint256)', 'function pagar(address,uint256,uint16,uint16,bytes32)', 'function transfer(address,uint256) returns (bool)', 'function approve(address,uint256) returns (bool)']);
const ler = (functionName, args = []) => rede.readContract({ address: C, abi, functionName, args });
const G = (n) => BigInt(n) * 10n ** 18n, ref = refDaFazenda(G2.address);
const req = (p, b) => fetch(API + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ s: r.status, ...(await r.json()) }));
const mandar = (bruta, valor = 1000, r = ref) => req('/api/queima/mandar', { bruta, ref: r, valor });
const preparar = (valor = 1000, conta = G2.address, r = ref) => req('/api/queima/preparar', { conta, ref: r, valor });
const montar = (p, valor, mais = {}, quem = G2) => quem.signTransaction({ type: 'eip1559', chainId: 31337, to: C, value: 0n, data: dadosDaQueima(ref, G(valor)), nonce: p.nonce, gas: BigInt(p.gas), maxFeePerGas: BigInt(p.maxFeePerGas), maxPriorityFeePerGas: BigInt(p.maxPriorityFeePerGas), ...mais });
let ok = 0; const caso = (n, c, e) => { assert.ok(c, n + ' — ' + JSON.stringify(e, (k, v) => (typeof v === 'bigint' ? String(v) : v))); console.log('ok  ', n); ok++; };

const eth0 = await rede.getBalance({ address: TAXAS });
let p = await preparar();
caso('prepara para quem não tem ETH', p.s === 200 && p.nonce === 0 && await rede.getBalance({ address: G2.address }) === 0n, p);
caso('pedido que o servidor não criou', (await preparar(1000, G2.address, '0x' + 'ab'.repeat(32))).s === 404);
for (const v of [0, -5, 1.5, '1e9', 'abc', null, 1e10]) caso('valor recusado: ' + v, (await preparar(v)).s === 400);
caso('sem GRAO suficiente', (await preparar(50_001)).s === 400 && (await preparar(1, POBRE.address)).s === 400);
const pagar = (args) => encodeFunctionData({ abi, functionName: 'pagar', args });
const golpes = {
  'mandar GRAO para o ladrão': { data: encodeFunctionData({ abi, functionName: 'transfer', args: [POBRE.address, G(1000)] }) },
  'liberar GRAO para o ladrão': { data: encodeFunctionData({ abi, functionName: 'approve', args: [POBRE.address, G(1000)] }) },
  'queimar só metade': { data: pagar([POBRE.address, G(1000), 5000, 0, ref]) },
  'mandar para mineradores em vez de queimar': { data: pagar([ZERO, G(1000), 0, 10000, ref]) },
  'queimar outro valor': { data: dadosDaQueima(ref, G(1)) },
  'outro pedido nos dados': { data: dadosDaQueima('0x' + 'cd'.repeat(32), G(1000)) },
  'dados a mais no fim': { data: dadosDaQueima(ref, G(1000)) + '00' },
  'outro contrato': { to: POBRE.address }, 'com ETH junto': { value: 1n }, 'outra rede': { chainId: 1 },
  'taxa inflada para ficar com o ETH': { maxFeePerGas: BigInt(p.maxFeePerGas) * 50n }, 'gás inflado': { gas: 5_000_000n }, 'gás de menos': { gas: 22_000n }, 'taxa de menos': { maxFeePerGas: 1n, maxPriorityFeePerGas: 1n },
  'número de ordem no futuro': { nonce: 7 },
};
for (const [n, x] of Object.entries(golpes)) { const r = await mandar(await montar(p, 1000, x)); caso('golpe recusado: ' + n, r.s >= 400 && r.s < 500 && r.erro, r); }
for (const lixo of ['0x', '0x02', 'oi', null, '0x02' + 'ff'.repeat(100), '0x02' + 'f8'.repeat(5000)]) caso('lixo recusado', (await mandar(lixo)).s === 400);
caso('assinada por quem não tem GRAO', (await mandar(await montar(p, 1000, {}, POBRE))).s === 400);
caso('depois de tudo isso ninguém ganhou ETH e nada foi gasto', await rede.getBalance({ address: G2.address }) === 0n && await rede.getBalance({ address: POBRE.address }) === 0n && await rede.getBalance({ address: TAXAS }) === eth0 && await ler('balanceOf', [G2.address]) === G(50_000));

// de verdade
p = await preparar(); const oferta = await ler('totalSupply'), bruta = await montar(p, 1000);
const juntos = await Promise.all([mandar(bruta), mandar(bruta), mandar(bruta)]);
caso('três envios juntos da mesma queima: vale uma vez', juntos.filter((r) => r.s === 200).length === 1 && await ler('balanceOf', [G2.address]) === G(49_000), juntos);
const feito = juntos.find((r) => r.s === 200);
const rec = await rede.getTransactionReceipt({ hash: feito.tx });
caso('quem queimou foi a própria carteira', feito.confirmada && feito.tx === keccak256(bruta) && rec.from.toLowerCase() === G2.address.toLowerCase() && rec.status === 'success');
caso('o GRAO foi destruído e não passou pela carteira das taxas', await ler('balanceOf', [TAXAS]) === 0n && oferta - await ler('totalSupply') >= G(1000));
const sobra = await rede.getBalance({ address: G2.address });
caso('a mesma queima não entra de novo', (await mandar(bruta)).s === 409);
// o ETH que sobrou é usado na próxima
const antes = await rede.getBalance({ address: TAXAS }), primeira = eth0 - antes; p = await preparar();
caso('a segunda queima', (await mandar(await montar(p, 1000))).s === 200);
const segunda = antes - await rede.getBalance({ address: TAXAS });
caso('a segunda usa o ETH que sobrou da primeira', sobra > 0n && segunda < primeira, [primeira, segunda, sobra]);
let ult; for (let i = 0; i < 12; i++) { p = await preparar(100); ult = await mandar(await montar(p, 100), 100); if (ult.s !== 200) break; }
caso('há um limite de taxas grátis por dia por carteira', ult.s === 429 && /limite de 4 pagamentos/.test(ult.erro), ult);
console.log(`pagamento sem MetaMask, API: ${ok} casos ok`);
