// Confere a corrente de hashes de todos os blocos pela API pública (independente do servidor).
//   SITE=https://graocripto.com.br node testes/conferir-corrente.mjs
import { hashDoBloco, HASH_ZERO } from '../comum/hashbloco.js';
const SITE = process.env.SITE || 'https://graocripto.com.br';
// o servidor limita 120 pedidos por minuto por IP: ao receber 429, espera e tenta de novo
async function pegar(url) {
  for (;;) {
    const r = await fetch(url);
    if (r.status !== 429) return r.json();
    await new Promise((ok) => setTimeout(ok, 15000));
  }
}
const { total } = await pegar(`${SITE}/api/explorador?limite=1`);
let anterior = HASH_ZERO, ok = 0;
const ruins = [];
for (let n = 1; n <= total; n++) {
  const { info, trabalho } = await pegar(`${SITE}/api/bloco/${n}`);
  const calculado = hashDoBloco({ numero: n, minuto: info.minuto, desafio: info.desafio, recompensa: info.recompensa, anterior, trabalho });
  if (calculado !== info.hash || info.anterior !== anterior) ruins.push(n); else ok++;
  anterior = info.hash; // segue a corrente publicada
}
console.log(`${total} blocos: ${ok} conferem${ruins.length ? ' | NÃO conferem: ' + ruins.join(', ') : ''}`);
process.exitCode = ruins.length ? 1 : 0;
