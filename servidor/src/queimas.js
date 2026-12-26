// Queimas com código de pedido (Fazenda e Cápsula): 100% do GRAO destruído, com um `ref` que o próprio
// servidor criou. A tabela refs_internas diz às mensagens (mensagens.js) que esse pagamento não é uma
// mensagem recusada. Também é daqui o relógio usado pelos dois (nos testes, dá para adiantar).
import fs from 'node:fs';
import { db } from './db.js';

db.exec('CREATE TABLE IF NOT EXISTS refs_internas (ref TEXT PRIMARY KEY, tipo TEXT NOT NULL)');
const gravar = db.prepare('INSERT OR IGNORE INTO refs_internas (ref, tipo) VALUES (?, ?)');
const conhecida = db.prepare('SELECT 1 FROM refs_internas WHERE ref = ?');
export const refConhecida = (ref) => Boolean(conhecida.get(String(ref).toLowerCase()));
export const registrarRef = (ref, tipo) => gravar.run(ref.toLowerCase(), tipo);

const ZERO = '0x0000000000000000000000000000000000000000';
const WEI = 10n ** 18n;
const q = db.prepare("SELECT valor, tx FROM pagamentos WHERE ref = ? AND recebedor = ? AND para_mineradores = '0' AND queimado = valor ORDER BY bloco, log");
/** GRAO inteiros queimados para um ref, e a última transação. */
export function queimadoPara(ref) {
  const l = q.all(ref.toLowerCase(), ZERO);
  return { grao: Number(l.reduce((s, p) => s + BigInt(p.valor), 0n) / WEI), tx: l.at(-1)?.tx || null };
}

// só nos testes (servidor sem mercado): arquivo com quantos segundos adiantar o relógio
const ARQ = process.env.MERCADO === 'desligado' ? process.env.HORA_TESTE_ARQ : null;
export function agora() {
  let extra = 0;
  if (ARQ) try { extra = Number(fs.readFileSync(ARQ, 'utf8')) || 0; } catch { /* sem adiantar */ }
  return Math.floor(Date.now() / 1000) + extra;
}

export class Recusa extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }
