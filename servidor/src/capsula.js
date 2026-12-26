// Cápsula do tempo: guarda cartas fechadas (ver comum/capsula.js) e só entrega o conteúdo depois da data.
// O servidor não tem a chave: não sabe para quem é nem o que diz. Paga com queima de GRAO.
import { randomBytes, createHmac } from 'node:crypto';
import { db } from './db.js';
import { config } from './config.js';
import './pagamentos.js';
import { registrarRef, queimadoPara, agora, Recusa } from './queimas.js';
import { refDaCarta, diaParaUnix, precoDaCarta, CORES } from '../../comum/capsula.js';

export const ligada = process.env.CAPSULA === 'ligada';
const POR_IP_DIA = Number(process.env.CAPSULA_IP_DIA || 10);
const SEM_PAGAR_MAX = 2000; // no total, para ninguém encher o disco de graça
const PRAZO_PAGAR = 7 * 86400;

db.exec(`
CREATE TABLE IF NOT EXISTS capsulas (
  id TEXT PRIMARY KEY,
  capa TEXT NOT NULL,       -- "para" e "de", cifrados: aparecem no envelope para quem tem o cartão
  corpo TEXT NOT NULL,      -- a carta cifrada
  cor TEXT NOT NULL,
  abre_em INTEGER NOT NULL,
  preco INTEGER NOT NULL,
  criada_em INTEGER NOT NULL,
  paga_em INTEGER,
  tx TEXT,
  quem TEXT                 -- resumo do IP, só para o limite por dia; apagado quando a carta é paga
);
CREATE INDEX IF NOT EXISTS capsulas_sem_pagar ON capsulas (criada_em) WHERE paga_em IS NULL;
`);
const q = {
  uma: db.prepare('SELECT * FROM capsulas WHERE id = ?'),
  nova: db.prepare('INSERT INTO capsulas (id, capa, corpo, cor, abre_em, preco, criada_em, quem) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
  pagar: db.prepare('UPDATE capsulas SET paga_em = ?, tx = ?, quem = NULL WHERE id = ? AND paga_em IS NULL'),
  semPagar: db.prepare('SELECT COUNT(*) n FROM capsulas WHERE paga_em IS NULL'),
  doIp: db.prepare('SELECT COUNT(*) n FROM capsulas WHERE paga_em IS NULL AND quem = ? AND criada_em > ?'),
  velhas: db.prepare('SELECT id FROM capsulas WHERE paga_em IS NULL AND criada_em < ?'),
  apagar: db.prepare('DELETE FROM capsulas WHERE id = ? AND paga_em IS NULL'),
  resumo: db.prepare('SELECT COUNT(*) n, MIN(CASE WHEN abre_em > ? THEN abre_em END) proxima FROM capsulas WHERE paga_em IS NOT NULL'),
};

const FECHADO = (max) => new RegExp(`^[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22,${max}}$`);
const CAPA = FECHADO(1200), CORPO = FECHADO(13500);

function conferirPagamento(c) {
  if (c.paga_em) return c;
  const p = queimadoPara(refDaCarta(c.id));
  if (p.grao >= c.preco) { q.pagar.run(agora(), p.tx, c.id); return q.uma.get(c.id); }
  return { ...c, pago: p.grao };
}

/** Apaga o que ficou 7 dias sem pagamento (conferindo antes se não foi pago). */
export function limparSemPagar() {
  for (const { id } of q.velhas.all(agora() - PRAZO_PAGAR)) if (!conferirPagamento(q.uma.get(id)).paga_em) q.apagar.run(id);
}

export function criar({ capa, corpo, data, cor } = {}, ip = '') {
  if (!CAPA.test(capa || '') || !CORPO.test(corpo || '')) throw new Recusa('carta inválida ou longa demais');
  if (!CORES.includes(cor)) throw new Recusa('cor do lacre inválida');
  const t = agora(), abreEm = diaParaUnix(data), preco = abreEm && precoDaCarta(abreEm, t);
  if (!preco) throw new Recusa('escolha uma data no futuro, até 5 anos');
  limparSemPagar();
  const quem = createHmac('sha256', config.segredo).update('capsula:' + ip).digest('hex').slice(0, 24);
  if (q.doIp.get(quem, t - 86400).n >= POR_IP_DIA || q.semPagar.get().n >= SEM_PAGAR_MAX) throw new Recusa('muitas cartas sem pagamento; pague as que já fez ou volte amanhã', 429);
  const id = randomBytes(16).toString('hex');
  registrarRef(refDaCarta(id), 'capsula');
  q.nova.run(id, capa, corpo, cor, abreEm, preco, t, quem);
  return { id, ref: refDaCarta(id), preco, abreEm };
}

export function ver(id) {
  let c = q.uma.get(id);
  if (!c) throw new Recusa('carta não encontrada', 404);
  c = conferirPagamento(c);
  const t = agora(), aberta = Boolean(c.paga_em) && t >= c.abre_em;
  return {
    id, capa: c.capa, cor: c.cor, abreEm: c.abre_em, preco: c.preco, agora: t, tx: c.tx || null,
    situacao: !c.paga_em ? 'esperando-pagamento' : aberta ? 'aberta' : 'lacrada',
    ...(c.paga_em ? {} : { ref: refDaCarta(id), pago: c.pago || 0 }),
    ...(aberta ? { corpo: c.corpo } : {}),
  };
}
export function resumo() { const r = q.resumo.get(agora()); return { lacradas: r.n, proxima: r.proxima }; }
