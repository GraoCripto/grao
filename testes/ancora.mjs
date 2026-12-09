// Confere a âncora: o hash do último bloco gravado no contrato bate com o do servidor,
// e a corrente inteira recalculada termina nesse hash.
//   SITE=http://127.0.0.1:3049 CONTRATO=0x… node testes/ancora.mjs
import { createPublicClient, http, parseAbi } from '../servidor/node_modules/viem/_esm/index.js';
import { hashDoBloco, HASH_ZERO } from '../comum/hashbloco.js';
import assert from 'node:assert/strict';
const SITE = process.env.SITE, RPC = process.env.RPC || 'https://sepolia.base.org';
const l = createPublicClient({ transport: http(RPC) });
// v3: o registro em vigor (a proposta que já passou da espera conta, mesmo antes de alguém chamar efetivar)
const abi = parseAbi(['function registroEmVigor() view returns (uint64, uint64, uint256, bytes32, bytes32)']);
const ler = (f) => l.readContract({ address: process.env.CONTRATO, abi, functionName: f });
const [epoca, blocosNaRede, , , hashNaRede] = await ler('registroEmVigor');
assert.ok(epoca > 0n, 'nenhum registro ainda');
// recalcula a corrente do bloco 1 até o ancorado, só com dados públicos
let anterior = HASH_ZERO;
for (let n = 1; n <= Number(blocosNaRede); n++) {
  const { info, trabalho } = await fetch(`${SITE}/api/bloco/${n}`).then((r) => r.json());
  anterior = hashDoBloco({ numero: n, minuto: info.minuto, desafio: info.desafio, recompensa: info.recompensa, anterior, trabalho });
}
assert.equal(anterior, hashNaRede, 'a corrente recalculada não termina no hash gravado no contrato');
console.log(`registro ${epoca}: contrato ancorou o bloco ${blocosNaRede} com ${hashNaRede.slice(0, 18)}…; corrente recalculada de 1 a ${blocosNaRede} termina nele ✓`);
