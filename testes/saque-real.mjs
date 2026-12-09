// Saque de verdade na rede configurada em servidor/.env: quem paga a taxa é a chave passada; o GRAO vai para `conta`.
//   node testes/saque-real.mjs <conta> <chave-que-paga-a-taxa>
import { createPublicClient, createWalletClient, http, parseAbi, formatUnits } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
import { baseSepolia } from '../servidor/node_modules/viem/_esm/chains/index.js';
import fs from 'node:fs';
const env = Object.fromEntries(fs.readFileSync('servidor/.env', 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const [conta, arqChave] = process.argv.slice(2);
const pagador = privateKeyToAccount(fs.readFileSync(arqChave, 'utf8').trim());
const leitor = createPublicClient({ chain: baseSepolia, transport: http(env.RPC_URL) });
const carteira = createWalletClient({ chain: baseSepolia, transport: http(env.RPC_URL), account: pagador });
const abi = parseAbi(['function sacar(address,uint256,bytes32[])', 'function balanceOf(address) view returns (uint256)', 'function totalSupply() view returns (uint256)', 'function emitido() view returns (uint256)', 'function blocos() view returns (uint64)', 'function emissaoAte(uint256) view returns (uint256)']);
const c = { address: env.CONTRATO, abi };
const p = await fetch(`https://graocripto.com.br/api/prova/${conta.toLowerCase()}`).then((r) => r.json());
console.log(`prova da época ${p.epoca}: total ${formatUnits(BigInt(p.total), 18)} GRAO`);
const hash = await carteira.writeContract({ ...c, functionName: 'sacar', args: [conta, BigInt(p.total), p.prova] });
const r = await leitor.waitForTransactionReceipt({ hash });
console.log(`saque ${r.status}: https://sepolia.basescan.org/tx/${hash}`);
const ler = (f, a = []) => leitor.readContract({ ...c, functionName: f, args: a });
const blocos = await ler('blocos');
console.log(`saldo da conta: ${formatUnits(await ler('balanceOf', [conta]), 18)} GRAO | em circulação: ${formatUnits(await ler('totalSupply'), 18)} | limite da curva para ${blocos} blocos: ${formatUnits(await ler('emissaoAte', [blocos]), 18)}`);
