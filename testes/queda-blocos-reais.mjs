// Refaz a dificuldade de todos os blocos reais (dados públicos de /api/conferir/blocos) pelos dois
// caminhos, o do servidor (minerio.js, com banco) e o da conferência (conferir.js, em memória):
//  1. com a regra antiga, os dois têm que dar o `t` que cada bloco usou de verdade;
//  2. com a queda rápida ligada num minuto do meio, nada muda antes dele, e depois os dois concordam.
// Uso: BLOCOS=<pasta com os .json> BANCO=/tmp/x.db SEGREDO=teste INICIO=1 [DIFIC_QUEDA_DESDE=n] node testes/queda-blocos-reais.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { tDoMinuto, JANELA_HISTORICO as J } from '../comum/trabalho.js';
const { tDaConta } = await import('../servidor/src/minerio.js');
const { config } = await import('../servidor/src/config.js');
const { db, idDe } = await import('../servidor/src/db.js');

const pasta = process.env.BLOCOS, D = config.dificMin, desde = config.quedaDesde;
const blocos = readdirSync(pasta).filter((f) => f.endsWith('.json')).flatMap((f) => JSON.parse(readFileSync(`${pasta}/${f}`, 'utf8'))).sort((a, b) => a[0] - b[0]);
const insB = db.prepare("INSERT INTO blocos (numero, minuto, recompensa, peso_total, mineradores, fechado_em) VALUES (?, ?, '0', 0, 0, 0)");
const insT = db.prepare('INSERT INTO trab (bloco, cid, peso) VALUES (?, ?, ?)');
db.transaction(() => { for (const b of blocos) { insB.run(b[0], b[1]); for (const [c, p] of b[5]) insT.run(b[0], idDe(c), p); } })();

const hist = new Map();
let conferidos = 0, antes = 0, mudou = 0;
for (const [numero, minuto, , , , trabalho, compromisso, shares] of blocos) {
  if (compromisso) for (const [conta, tReal] of shares) {
    const h = hist.get(conta) || [], recentes = [];
    for (let k = h.length - 1; k >= 0 && recentes.length < J.blocos; k--) {
      if (h[k][0] < minuto - J.de) break;
      if (h[k][0] <= minuto - J.ate) recentes.push(h[k]);
    }
    const tConf = tDoMinuto({ dificMin: D, minuto, recentes, quedaDesde: desde }), tServ = tDaConta(conta, minuto);
    assert.equal(tServ, tConf, `bloco ${numero} ${conta}: servidor ${tServ}, conferência ${tConf}`);
    if (desde === null || minuto < desde) { assert.equal(tServ, tReal, `bloco ${numero} ${conta}: refeito ${tServ}, usado ${tReal}`); antes++; }
    else if (tServ !== tReal) { assert.ok(tServ < tReal); mudou++; }
    conferidos++;
  }
  for (const [c, p] of trabalho) { if (!hist.has(c)) hist.set(c, []); hist.get(c).push([minuto, p]); }
}
assert.ok(conferidos > 1000);
console.log(`${blocos.length} blocos, ${conferidos} dificuldades refeitas: servidor = conferência em todas; ${antes} iguais às usadas de verdade; ${mudou} seriam menores com a regra nova (início: ${desde ?? 'desligada'})`);
