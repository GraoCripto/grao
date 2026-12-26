// O contrato compilado deste código é o MESMO que está na Base? Compara byte a byte (fora os valores que o
// construtor grava dentro do código: início, espera…). Só leitura.   RPC=https://... node testes/contrato-na-rede.mjs
import fs from 'node:fs';
import { createPublicClient, http } from 'viem';
import { OFICIAL } from '../comum/oficial.js';

const art = JSON.parse(fs.readFileSync('contrato/out/Grao.sol/Grao.json', 'utf8')).deployedBytecode;
const rede = createPublicClient({ transport: http(process.env.RPC || 'https://base-rpc.publicnode.com', { retryCount: 5 }) });
const limpar = (codigo) => {
  const b = Buffer.from(codigo.slice(2), 'hex');
  for (const lugares of Object.values(art.immutableReferences || {})) for (const { start, length } of lugares) b.fill(0, start, start + length);
  return b;
};
const [meu, dela] = [limpar(art.object), limpar(await rede.getCode({ address: OFICIAL.contrato }))];
if (!meu.equals(dela)) { console.error(`DIFERENTE: ${meu.length} bytes aqui, ${dela.length} na rede (${OFICIAL.contrato})`); process.exit(1); }
console.log(`ok   o contrato ${OFICIAL.contrato} na Base é este código (${meu.length} bytes)`);
