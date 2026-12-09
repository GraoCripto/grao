// Monta um banco de teste com histórico sintético: `blocos` blocos, cada um com `porBloco`
// mineradores tirados de um conjunto de `contas` endereços (os mesmos do simulador de carga).
//   BANCO=/w/testes/dados/carga-1/grao.db INICIO=<unix> node testes/carga-banco.mjs 1440 300 1000
// Os hashes dos blocos são preenchidos pelo próprio servidor na partida (preencherHashes).
import { createHash } from 'node:crypto';

const [blocos, porBloco, nContas] = process.argv.slice(2).map(Number);
const { db, gravarEstado, idDe } = await import('../servidor/src/db.js');
const { recompensaDoBloco } = await import('../comum/curva.js');

export const endereco = (i) => '0x' + createHash('sha256').update('carga-' + i).digest('hex').slice(0, 40);

const insBloco = db.prepare('INSERT INTO blocos (numero, minuto, recompensa, peso_total, mineradores, fechado_em) VALUES (?, ?, ?, ?, ?, ?)');
const insTrab = db.prepare('INSERT INTO trab (bloco, cid, peso) VALUES (?, ?, ?)');
const totais = new Map();
const inicio = Number(process.env.INICIO);
db.transaction(() => {
  for (let n = 1; n <= blocos; n++) {
    const rec = recompensaDoBloco(n);
    const parte = rec / BigInt(porBloco);
    const base = (n * 7919) % nContas;
    for (let k = 0; k < porBloco; k++) {
      const c = endereco((base + k) % nContas);
      insTrab.run(n, idDe(c), 1);
      const t = totais.get(c) || { total: 0n, blocos: 0, primeiro: n };
      t.total += parte; t.blocos++; t.ultimo = n;
      totais.set(c, t);
    }
    insBloco.run(n, n - 1, rec.toString(), porBloco, porBloco, inicio + n * 60);
  }
  const insConta = db.prepare('INSERT INTO contas (conta, total, blocos, primeiro_bloco, ultimo_bloco) VALUES (?, ?, ?, ?, ?)');
  for (const [c, t] of totais) insConta.run(c, t.total.toString(), t.blocos, t.primeiro, t.ultimo);
  gravarEstado('ultimo_bloco', blocos);
  gravarEstado('ultimo_minuto', blocos - 1);
})();
console.log(`banco de carga: ${blocos} blocos × ${porBloco} mineradores = ${blocos * porBloco} linhas de trabalho, ${totais.size} contas`);
