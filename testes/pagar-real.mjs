// Na rede de testes pública: saca o GRAO de `conta` e paga 3 pedidos com divisões diferentes,
// conferindo o evento Pago pela API do servidor e os saldos na blockchain.
//   API=http://127.0.0.1:3049 CONTRATO=0x… node testes/pagar-real.mjs <arquivo-da-chave>
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createPublicClient, createWalletClient, http, parseAbi, keccak256, toHex, formatUnits } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
import { baseSepolia } from '../servidor/node_modules/viem/_esm/chains/index.js';
const API = process.env.API, C = process.env.CONTRATO, RPC = 'https://sepolia.base.org';
const eu = privateKeyToAccount(fs.readFileSync(process.argv[2], 'utf8').trim());
const l = createPublicClient({ chain: baseSepolia, transport: http(RPC) });
const w = createWalletClient({ chain: baseSepolia, transport: http(RPC), account: eu });
const abi = parseAbi(['function sacar(address,uint256,bytes32[])', 'function pagar(address,uint256,uint16,uint16,bytes32)', 'function balanceOf(address) view returns (uint256)', 'function totalSupply() view returns (uint256)', 'function reciclado() view returns (uint256)', 'function emitido() view returns (uint256)', 'function blocos() view returns (uint64)', 'function emissaoAte(uint256) view returns (uint256)']);
const ler = (f, a = []) => l.readContract({ address: C, abi, functionName: f, args: a });
const g = (v) => Number(formatUnits(v, 18)).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const enviar = async (f, a) => { const h = await w.writeContract({ address: C, abi, functionName: f, args: a }); const r = await l.waitForTransactionReceipt({ hash: h }); assert.equal(r.status, 'success'); await new Promise((ok) => setTimeout(ok, 3000)); return h; };

const p = await fetch(`${API}/api/prova/${eu.address.toLowerCase()}`).then((r) => r.json());
if ((await ler('balanceOf', [eu.address])) < 200n * 10n ** 18n) await enviar('sacar', [eu.address, BigInt(p.total), p.prova]);
console.log('sacou', g(await ler('balanceOf', [eu.address])), 'GRAO');

const UM = 10n ** 18n;
const casos = [
  ['site do GRAO, metade queima e metade mineradores', '0x15d34aaf54267db7d7c367839aaf71a00a2c6a65', 100n * UM, 5000, 5000],
  ['parceiro, tudo para quem vende', '0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc', 30n * UM, 0, 0],
  ['misto 20% queima, 30% mineradores', '0x976ea74026e726554db657fa54763abd0c3a0aa9', 10n * UM, 2000, 3000],
];
for (const [nome, rec, valor, q, m] of casos) {
  const sup0 = await ler('totalSupply'), rec0 = await ler('reciclado'), bal0 = await ler('balanceOf', [rec]);
  const ref = keccak256(toHex('teste-' + nome + '-' + Date.now()));
  await enviar('pagar', [rec, valor, q, m, ref]);
  const queimado = sup0 - (await ler('totalSupply')), mineradores = (await ler('reciclado')) - rec0, recebeu = (await ler('balanceOf', [rec])) - bal0;
  assert.equal(queimado, (valor * BigInt(q)) / 10000n);
  assert.equal(mineradores, (valor * BigInt(m)) / 10000n);
  assert.equal(recebeu, valor - queimado - mineradores);
  // o servidor lê a blockchain a cada 10 s: espera o pagamento aparecer (até 90 s)
  let api = [];
  for (let t = 0; t < 30 && !api.length; t++) {
    api = await fetch(`${API}/api/pagamento/${ref}`).then((r) => r.json());
    if (!api.length) await new Promise((ok) => setTimeout(ok, 3000));
  }
  assert.equal(api.length, 1); assert.equal(api[0].recebedor.toLowerCase(), rec); assert.equal(BigInt(api[0].paraRecebedor), recebeu);
  console.log(`${nome}: ${g(valor)} → vendedor ${g(recebeu)}, queimado ${g(queimado)}, mineradores ${g(mineradores)} | API confere`);
}
const blocos = await ler('blocos');
assert.ok((await ler('emitido')) <= (await ler('emissaoAte', [blocos])));
console.log('emitido dentro da curva ✓ | caixa dos mineradores:', g(await ler('reciclado')), 'GRAO');
