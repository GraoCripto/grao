// Confere a blockchain e testa pagamentos com GRAO (divisão escolhida por quem vende).
import { createPublicClient, createWalletClient, http, keccak256, toHex, formatUnits } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
import { abi } from '../servidor/src/publicacao.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const CONTRATO = process.env.CONTRATO;
const API = 'http://127.0.0.1:3040';
const chain = { id: 31337, name: 'anvil', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:8545'] } } };
const leitor = createPublicClient({ chain, transport: http() });
const A = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a'); // minerador A
const carteiraA = createWalletClient({ chain, transport: http(), account: A });
const c = { address: CONTRATO, abi: [...abi, ...(await import('../servidor/node_modules/viem/_esm/index.js')).parseAbi(['function balanceOf(address) view returns (uint256)', 'function emitido() view returns (uint256)', 'function pago() view returns (uint256)'])] };
const ler = (f, args = []) => leitor.readContract({ ...c, functionName: f, args });
const g = (v) => Number(formatUnits(v, 18)).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const contas = JSON.parse(fs.readFileSync('/w/testes/saida/contas.json', 'utf8'));

// 1. o saque do navegador chegou de verdade
const saldoDestino = await ler('balanceOf', [contas.destino]);
if (process.env.CONFERIR_NAVEGADOR) { assert.ok(saldoDestino > 0n); console.log('carteira que sacou pelo navegador tem', g(saldoDestino), 'GRAO na blockchain'); }

// 2. o minerador A saca (qualquer um pode chamar, o GRAO vai para A)
const p = await fetch(`${API}/api/prova/${A.address.toLowerCase()}`).then((r) => r.json());
let h = await carteiraA.writeContract({ ...c, functionName: 'sacar', args: [A.address, BigInt(p.total), p.prova] });
await leitor.waitForTransactionReceipt({ hash: h });
const saldoA = await ler('balanceOf', [A.address]);
console.log('minerador A sacou', g(saldoA), 'GRAO');

// 3. A paga dois pedidos: um num site do GRAO (50% queima, 50% mineradores) e um num parceiro (100% para ele)
const LOJA = '0x15d34aaf54267db7d7c367839aaf71a00a2c6a65';
const PARCEIRO = '0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc';
const supplyAntes = await ler('totalSupply');
const ref = keccak256(toHex('pedido-teste-cifrix-001'));
h = await carteiraA.writeContract({ ...c, functionName: 'pagar', args: [LOJA, 100n * 10n ** 18n, 5000, 5000, ref] });
await leitor.waitForTransactionReceipt({ hash: h });
const refP = keccak256(toHex('pedido-parceiro-007'));
h = await carteiraA.writeContract({ ...c, functionName: 'pagar', args: [PARCEIRO, 30n * 10n ** 18n, 0, 0, refP] });
await leitor.waitForTransactionReceipt({ hash: h });
const supplyDepois = await ler('totalSupply');
const reciclado = await ler('reciclado');
console.log('pedido no site do GRAO (100): queimados', g(supplyAntes - supplyDepois), '| para os mineradores', g(reciclado));
assert.equal(supplyAntes - supplyDepois, 50n * 10n ** 18n);
assert.equal(reciclado, 50n * 10n ** 18n);
const parceiroSaldo = await ler('balanceOf', [PARCEIRO]);
console.log('pedido no parceiro (30): parceiro recebeu', g(parceiroSaldo), 'GRAO');
assert.equal(parceiroSaldo, 30n * 10n ** 18n);
for (const [r, nome, recebedor, esperado] of [[ref, 'site do GRAO', LOJA, 0n], [refP, 'parceiro', PARCEIRO, 30n * 10n ** 18n]]) {
  const pg = await fetch(`${API}/api/pagamento/${r}`).then((x) => x.json());
  assert.equal(pg.length, 1);
  assert.equal(pg[0].recebedor.toLowerCase(), recebedor);
  assert.equal(BigInt(pg[0].paraRecebedor), esperado);
  console.log(`${nome} confere o pedido pela API: ${g(BigInt(pg[0].valor))} GRAO, para ele ${g(BigInt(pg[0].paraRecebedor))}, queimado ${g(BigInt(pg[0].queimado))}, mineradores ${g(BigInt(pg[0].paraMineradores))}`);
}

// 4. invariantes na blockchain
const blocos = await ler('blocos');
const emitido = await ler('emitido');
const limite = await ler('emissaoAte', [blocos]);
console.log(`blocos publicados ${blocos} | GRAO novo emitido ${g(emitido)} | limite da curva ${g(limite)} | em circulação ${g(supplyDepois)}`);
assert.ok(emitido <= limite, 'emitido nunca passa da curva');
console.log('ok: tudo dentro da curva');
