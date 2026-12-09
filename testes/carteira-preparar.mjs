// Prepara o banco do teste da carteira: blocos sintéticos para W e X, um registro proposto pelo
// servidor e esperando valer no contrato local (anvil). Nada encosta na rede real.
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
const { db, idDe } = await import('../servidor/src/db.js');
const { recompensaDoBloco } = await import('../comum/curva.js');
const { preencherHashes } = await import('../servidor/src/minerio.js');
const pub = await import('../servidor/src/publicacao.js');

const W = privateKeyToAccount('0x' + '11'.repeat(32)).address.toLowerCase();
const X = privateKeyToAccount('0x' + '22'.repeat(32)).address.toLowerCase();
const Q = privateKeyToAccount('0x' + '44'.repeat(32)).address.toLowerCase();
// R: usada pelo teste de tela (recupera pela chave); S: sobra com saque disponível para o teste do teto
const R = privateKeyToAccount('0x' + '55'.repeat(32)).address.toLowerCase();
const S = privateKeyToAccount('0x' + '66'.repeat(32)).address.toLowerCase();
const insBloco = db.prepare('INSERT INTO blocos (numero, minuto, recompensa, peso_total, mineradores, fechado_em) VALUES (?, ?, ?, ?, ?, ?)');
const insTrab = db.prepare('INSERT INTO trab (bloco, cid, peso) VALUES (?, ?, ?)');
const insConta = db.prepare(`INSERT INTO contas (conta, total, blocos, primeiro_bloco, ultimo_bloco) VALUES (?, ?, 1, ?, ?)
  ON CONFLICT(conta) DO UPDATE SET total = excluded.total, blocos = blocos + 1, ultimo_bloco = excluded.ultimo_bloco`);
for (let n = 1; n <= 3; n++) {
  db.transaction(() => {
    const rec = recompensaDoBloco(n);
    for (const conta of [W, X, Q, R, S]) {
      insTrab.run(n, idDe(conta), 1);
      const antes = BigInt(db.prepare('SELECT total FROM contas WHERE conta = ?').get(conta)?.total || '0');
      insConta.run(conta, (antes + rec / 5n).toString(), n, n);
    }
    insBloco.run(n, n - 1, rec.toString(), 5, 5, Number(process.env.INICIO) + n * 60);
    db.prepare("INSERT INTO estado (chave, valor) VALUES ('ultimo_bloco', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor").run(String(n));
  })();
}
preencherHashes();
const n = await pub.publicarEpoca();
if (n !== 1) throw new Error('registro não proposto: ' + n);
console.log('registro 1 proposto para', W, X, Q, R, S);
process.exit(0);
