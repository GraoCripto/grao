// Contas de teste: A, B e C mineraram; D minerou e manda o GRAO para E (vínculo); F nunca minerou.
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
const { db, idDe } = await import('../servidor/src/db.js');
await import('../servidor/src/apelidos.js');
const k = (h) => privateKeyToAccount('0x' + h.repeat(32)).address.toLowerCase();
const ins = db.prepare('INSERT INTO contas (conta, total, blocos, primeiro_bloco, ultimo_bloco, destino) VALUES (?, ?, ?, ?, ?, ?)');
ins.run(k('11'), '1000000000000000000000', 1500, 10, 2900, null);
ins.run(k('22'), '500000000000000000000', 40, 2000, 2900, null);
ins.run(k('33'), '500000000000000000000', 1, 2500, 2500, null);
ins.run(k('44'), '500000000000000000000', 200, 100, 2500, k('55'));
db.prepare('INSERT INTO blocos (numero, minuto, recompensa, peso_total, mineradores, fechado_em) VALUES (1, 0, ?, 1, 1, ?)').run('1', Number(process.env.INICIO) + 60);
db.prepare('INSERT INTO trab (bloco, cid, peso) VALUES (1, ?, 1)').run(idDe(k('11')));
db.prepare("INSERT INTO apelidos (tx, log, conta, nome, chave, valor, criado_em) VALUES ('0x1', 0, ?, 'Semeador', 'semeador', '1', 1)").run(k('11'));
console.log('banco de teste pronto');
