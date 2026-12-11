// Prepara o teste do saque automático: registro 1 (blocos 1-3, W X Q R S) proposto no anvil local e
// os blocos 4-6 (W X Q S, sem R) no banco, para o servidor propor o registro 2. Nada encosta na rede real.
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
const { db, idDe } = await import('../servidor/src/db.js');
const { recompensaDoBloco } = await import('../comum/curva.js');
const { preencherHashes } = await import('../servidor/src/minerio.js');
const pub = await import('../servidor/src/publicacao.js');

const k = (h) => privateKeyToAccount('0x' + h.repeat(32)).address.toLowerCase();
const [W, X, Q, R, S] = [k('11'), k('22'), k('44'), k('55'), k('66')];
const insBloco = db.prepare('INSERT INTO blocos (numero, minuto, recompensa, peso_total, mineradores, fechado_em) VALUES (?, ?, ?, ?, ?, ?)');
const insTrab = db.prepare('INSERT INTO trab (bloco, cid, peso) VALUES (?, ?, ?)');
const insConta = db.prepare(`INSERT INTO contas (conta, total, blocos, primeiro_bloco, ultimo_bloco) VALUES (?, ?, 1, ?, ?)
  ON CONFLICT(conta) DO UPDATE SET total = excluded.total, blocos = blocos + 1, ultimo_bloco = excluded.ultimo_bloco`);
const est = db.prepare("INSERT INTO estado (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor");
function bloco(n, contas) {
  db.transaction(() => {
    const rec = recompensaDoBloco(n);
    for (const conta of contas) {
      insTrab.run(n, idDe(conta), 1);
      const antes = BigInt(db.prepare('SELECT total FROM contas WHERE conta = ?').get(conta)?.total || '0');
      insConta.run(conta, (antes + rec / BigInt(contas.length)).toString(), n, n);
    }
    insBloco.run(n, n - 1, rec.toString(), contas.length, contas.length, Number(process.env.INICIO) + n * 60);
    est.run('ultimo_bloco', String(n));
    est.run('ultimo_minuto', String(n - 1));
  })();
}
for (let n = 1; n <= 3; n++) bloco(n, [W, X, Q, R, S]);
preencherHashes();
if ((await pub.publicarEpoca()) !== 1) throw new Error('registro 1 não proposto');
for (let n = 4; n <= 6; n++) bloco(n, [W, X, Q, S]);
preencherHashes();
console.log('registro 1 proposto; blocos 4-6 esperando o registro 2');
process.exit(0);
