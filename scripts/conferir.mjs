// Confere o Grão sem confiar no servidor: refaz blocos, divisão e raízes e compara com o contrato.
//   node grao-conferir.mjs [--api https://graocripto.com.br] [--rpc https://base-rpc.publicnode.com] 
// Usa o contrato oficial, escrito em comum/oficial.js. Só para rede de teste: --contrato 0x… --desde-bloco N
// (o arquivo grao-conferir.mjs do site já vem com tudo dentro: só precisa do Node 18 ou mais novo)
import { conferir } from '../comum/conferir.js';

const arg = (nome, padrao) => { const i = process.argv.indexOf('--' + nome); return i > 0 ? process.argv[i + 1] : padrao; };
const api = arg('api', 'https://graocripto.com.br');
const rpc = arg('rpc', 'https://base-rpc.publicnode.com');
console.log(`Conferindo o Grão\n  servidor: ${api}\n  rede:     ${rpc}\n`);
const outro = arg('contrato');
const r = await conferir({ api, rpc, ...(outro ? { referencia: { contrato: outro, desdeBloco: arg('desde-bloco', 0) } } : {}), aoProgresso: (t) => process.stderr.write(`\r${t.padEnd(70).slice(0, 70)}`) });
process.stderr.write('\r' + ' '.repeat(70) + '\r');
for (const reg of r.registros) {
  const falhas = reg.verificacoes.filter((v) => !v.ok);
  console.log(`registro ${reg.numero} (${reg.formato}): ${reg.verificacoes.length - falhas.length}/${reg.verificacoes.length} conferências ok`);
  for (const v of falhas) console.log(`   FALHOU: ${v.nome}${v.detalhe ? ' — ' + v.detalhe : ''}`);
}
console.log(`\n${r.resumo.blocos} blocos (${r.resumo.blocosSemAncora} ainda sem registro na rede; trabalho conferido share por share em ${r.resumo.blocosComTrabalho}), ${r.resumo.registros} registros, ${r.resumo.saques} saques, ${r.resumo.pagamentos} pagamentos conferidos`);
if (r.resumo.desafios) console.log(`${r.resumo.desafios.blocos} desafios conferidos com a lista pública (${r.resumo.desafios.olhadosNaRede} sorteados e conferidos também na rede)`);
for (const a of r.avisos) console.log('aviso: ' + a);
if (r.ok) console.log('\nRESULTADO: tudo confere com o contrato ✓');
else { console.log(`\nRESULTADO: ${r.problemas.length} problema(s):`); for (const p of r.problemas) console.log(' - ' + p); }
process.exit(r.ok ? 0 : 1);
