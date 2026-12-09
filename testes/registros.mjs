// Confere a lista pública de um registro sem confiar no servidor do Grão:
// reconstrói a árvore de Merkle a partir dos saldos e compara a raiz com a gravada no contrato.
//   FONTE=https://graocripto.com.br/api/registros/ultimo node testes/registros.mjs
//   FONTE=arquivo.json RPC=https://sepolia.base.org node testes/registros.mjs
import fs from 'node:fs';
import { StandardMerkleTree } from '../servidor/node_modules/@openzeppelin/merkle-tree/dist/index.js';
import { createPublicClient, http, parseAbi } from '../servidor/node_modules/viem/_esm/index.js';
import assert from 'node:assert/strict';

const FONTE = process.env.FONTE || 'https://graocripto.com.br/api/registros/ultimo';
const RPC = process.env.RPC || 'https://sepolia.base.org';
const r = FONTE.startsWith('http') ? await fetch(FONTE).then((x) => x.json()) : JSON.parse(fs.readFileSync(FONTE, 'utf8'));
assert.equal(r.formato, 'grao-registro-v1');
const arvore = StandardMerkleTree.of(r.saldos, ['address', 'uint256']);
assert.equal(arvore.root, r.raiz, 'a raiz recalculada dos saldos não bate com a do arquivo');
const soma = r.saldos.reduce((s, [, v]) => s + BigInt(v), 0n);
assert.ok(soma <= BigInt(r.distribuido), 'a soma dos saldos passa do distribuído');
let naRede = '(não consultado)';
if (r.contrato && process.env.RPC !== 'nao') {
  const leitor = createPublicClient({ transport: http(RPC) });
  const abi = parseAbi(['function registroEmVigor() view returns (uint64, uint64, uint256, bytes32, bytes32)']); // v3
  const [epoca, , , raiz] = await leitor.readContract({ address: r.contrato, abi, functionName: 'registroEmVigor' });
  naRede = Number(epoca) === r.registro ? (raiz === r.raiz ? 'IGUAL à do contrato' : 'DIFERENTE da do contrato!') : `contrato já está no registro ${epoca} (este é o ${r.registro})`;
  if (Number(epoca) === r.registro) assert.equal(raiz, r.raiz, 'raiz diferente da do contrato');
}
console.log(`registro ${r.registro}: ${r.saldos.length} endereços, raiz recalculada confere, soma confere, raiz na rede: ${naRede}`);
