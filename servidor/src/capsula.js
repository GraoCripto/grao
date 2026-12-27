// Cápsula do tempo: guarda cartas fechadas (ver comum/capsula.js) e só entrega o conteúdo depois da data.
// O servidor não tem a chave: não sabe para quem é nem o que diz. Uma por dia é grátis em cada conexão;
// as outras são pagas com queima de GRAO. Quem abriu uma carta pode responder de graça, uma vez.
// Quem minera ganha cartas na hora: o GRAO do bloco só pode ser sacado horas depois, e a carta não precisa esperar.
import { randomBytes, createHmac } from 'node:crypto';
import { db, idDe } from './db.js';
import { mineradora } from './comunidade.js';
import { config } from './config.js';
import './pagamentos.js';
import { registrarRef, queimadoPara, agora, Recusa } from './queimas.js';
import { refDaCarta, diaParaUnix, precoDaCarta, CORES, BLOCOS_POR_CARTA, CARTAS_MINERANDO_DIA } from '../../comum/capsula.js';

export const ligada = process.env.CAPSULA === 'ligada';
const POR_IP_DIA = Number(process.env.CAPSULA_IP_DIA || 10);
const SEM_PAGAR_MAX = 2000; // no total, para ninguém encher o disco de graça
const PRAZO_PAGAR = 7 * 86400;
const MINERANDO_DIA = Number(process.env.CAPSULA_MINERANDO_DIA || 300); // ganhas minerando, por dia no site todo
const GRATIS_DIA = Number(process.env.CAPSULA_GRATIS_DIA || 200); // grátis por dia no site todo, para ninguém encher o disco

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
-- quem já usou a carta grátis de hoje (resumo do IP); os dias anteriores são apagados
CREATE TABLE IF NOT EXISTS capsulas_gratis (dia INTEGER NOT NULL, quem TEXT NOT NULL, PRIMARY KEY (dia, quem));
-- cartas ganhas minerando que a carteira já usou no dia; não diz qual carta é de quem
CREATE TABLE IF NOT EXISTS capsulas_minerando (dia INTEGER NOT NULL, conta TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (dia, conta));
`);
{ // respondida: já teve a resposta grátis. e_resposta: é uma resposta grátis (e por isso não dá direito a outra).
  const tem = new Set(db.prepare('PRAGMA table_info(capsulas)').all().map((c) => c.name));
  for (const c of ['respondida', 'e_resposta']) if (!tem.has(c)) db.exec(`ALTER TABLE capsulas ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
}
const q = {
  uma: db.prepare('SELECT * FROM capsulas WHERE id = ?'),
  nova: db.prepare('INSERT INTO capsulas (id, capa, corpo, cor, abre_em, preco, criada_em, quem) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
  pagar: db.prepare('UPDATE capsulas SET paga_em = ?, tx = ?, quem = NULL WHERE id = ? AND paga_em IS NULL'),
  semPagar: db.prepare('SELECT COUNT(*) n FROM capsulas WHERE paga_em IS NULL'),
  doIp: db.prepare('SELECT COUNT(*) n FROM capsulas WHERE paga_em IS NULL AND quem = ? AND criada_em > ?'),
  velhas: db.prepare('SELECT id FROM capsulas WHERE paga_em IS NULL AND criada_em < ?'),
  apagar: db.prepare('DELETE FROM capsulas WHERE id = ? AND paga_em IS NULL'),
  gratis: db.prepare('INSERT INTO capsulas (id, capa, corpo, cor, abre_em, preco, criada_em, paga_em) VALUES (?, ?, ?, ?, ?, 0, ?, ?)'),
  resposta: db.prepare('INSERT INTO capsulas (id, capa, corpo, cor, abre_em, preco, criada_em, paga_em, e_resposta) VALUES (?, ?, ?, ?, ?, 0, ?, ?, 1)'),
  respondida: db.prepare('UPDATE capsulas SET respondida = 1 WHERE id = ? AND respondida = 0'),
  usou: db.prepare('SELECT 1 FROM capsulas_gratis WHERE dia = ? AND quem = ?'),
  usar: db.prepare('INSERT INTO capsulas_gratis (dia, quem) VALUES (?, ?)'),
  usadas: db.prepare('SELECT COUNT(*) n FROM capsulas_gratis WHERE dia = ?'),
  blocosDesde: db.prepare('SELECT COUNT(*) n FROM trab WHERE cid = ? AND bloco >= (SELECT MIN(numero) FROM blocos WHERE minuto >= ?)'),
  ganhasUsadas: db.prepare('SELECT n FROM capsulas_minerando WHERE dia = ? AND conta = ?'),
  ganhasDoDia: db.prepare('SELECT COALESCE(SUM(n), 0) n FROM capsulas_minerando WHERE dia = ?'),
  usarGanha: db.prepare('INSERT INTO capsulas_minerando (dia, conta, n) VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1'),
  ganhasVelhas: db.prepare('DELETE FROM capsulas_minerando WHERE dia < ?'),
  diasVelhos: db.prepare('DELETE FROM capsulas_gratis WHERE dia < ?'),
  resumo: db.prepare('SELECT COUNT(*) n, MIN(CASE WHEN abre_em > ? THEN abre_em END) proxima FROM capsulas WHERE paga_em IS NOT NULL'),
};

const FECHADO = (max) => new RegExp(`^[A-Za-z0-9_-]{16}\\.[A-Za-z0-9_-]{22,${max}}$`);
const CAPA = FECHADO(1200), CORPO = FECHADO(37000); // texto, papel, letra e desenho, já cifrados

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

const hoje = () => Math.floor((agora() - 3 * 3600) / 86400); // o dia vira à meia-noite de Brasília
/** Uma casa com IPv6 troca de endereço à vontade dentro do mesmo /64: conta o /64 como uma conexão só. */
export function rede(ip) {
  if (!ip.includes(':') || /^::ffff:/i.test(ip)) return ip.replace(/^::ffff:/i, '');
  const [a, b] = ip.toLowerCase().split('::'), ini = a ? a.split(':') : [], fim = b ? b.split(':') : [];
  const g = b === undefined ? ini : [...ini, ...Array(Math.max(0, 8 - ini.length - fim.length)).fill('0'), ...fim];
  return g.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}
const quemE = (ip) => createHmac('sha256', config.segredo).update('capsula:' + rede(ip)).digest('hex').slice(0, 24);
const temGratis = (quem) => !q.usou.get(hoje(), quem) && q.usadas.get(hoje()).n < GRATIS_DIA;
const criarGratis = db.transaction((quem, dados) => {
  if (!temGratis(quem)) throw new Recusa('a carta grátis de hoje já foi usada nesta conexão; dá para pagar com GRAO ou voltar amanhã', 409);
  q.diasVelhos.run(hoje()); q.usar.run(hoje(), quem); q.gratis.run(...dados);
});

/** Cartas ganhas minerando hoje. A conta é a que minerou: quem entra com a carteira de destino usa as mesmas. */
function minerando(conta) {
  const m = conta && mineradora(conta);
  if (!m) return null;
  const blocos = q.blocosDesde.get(idDe(m.conta), Math.ceil((hoje() * 86400 + 3 * 3600 - config.inicio) / 60)).n;
  const usadas = q.ganhasUsadas.get(hoje(), m.conta)?.n || 0, ganhas = Math.min(CARTAS_MINERANDO_DIA, Math.floor(blocos / BLOCOS_POR_CARTA));
  const cabe = q.ganhasDoDia.get(hoje()).n < MINERANDO_DIA;
  return { conta: m.conta, blocos, usadas, tem: cabe ? Math.max(0, ganhas - usadas) : 0 };
}
const criarGanha = db.transaction((conta, dados) => {
  const m = minerando(conta);
  if (!m?.tem) throw new Recusa('você não tem carta ganha minerando agora; minere mais blocos hoje ou pague com GRAO', 409);
  q.ganhasVelhas.run(hoje()); q.usarGanha.run(hoje(), m.conta); q.gratis.run(...dados);
});
const podeResponder = (c, t) => Boolean(c.paga_em) && t >= c.abre_em && !c.respondida && !c.e_resposta;
const criarResposta = db.transaction((original, t, dados) => {
  const c = /^[0-9a-f]{32}$/.test(original) && q.uma.get(original);
  if (!c || !podeResponder(c, t)) throw new Recusa('a resposta grátis dessa carta não está mais disponível', 409);
  q.respondida.run(original); q.resposta.run(...dados);
});

export function criar({ capa, corpo, data, cor, gratis, resposta, ganha } = {}, ip = '', conta = null) {
  if (!CAPA.test(capa || '') || !CORPO.test(corpo || '')) throw new Recusa('carta inválida ou longa demais');
  if (!CORES.includes(cor)) throw new Recusa('cor do lacre inválida');
  const t = agora(), abreEm = diaParaUnix(data), preco = abreEm && precoDaCarta(abreEm, t);
  if (!preco) throw new Recusa('escolha uma data de hoje até 5 anos');
  limparSemPagar();
  const quem = quemE(ip);
  if (typeof resposta === 'string') {
    const id = randomBytes(16).toString('hex');
    criarResposta(resposta, t, [id, capa, corpo, cor, abreEm, t, t]);
    return { id, preco: 0, abreEm };
  }
  if (ganha === true) {
    if (!conta) throw new Recusa('entre com a carteira que minerou', 401);
    const id = randomBytes(16).toString('hex');
    criarGanha(conta, [id, capa, corpo, cor, abreEm, t, t]);
    return { id, preco: 0, abreEm };
  }
  if (gratis === true) {
    const id = randomBytes(16).toString('hex');
    criarGratis(quem, [id, capa, corpo, cor, abreEm, t, t]);
    return { id, preco: 0, abreEm };
  }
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
    ...(aberta ? { corpo: c.corpo, respostaGratis: podeResponder(c, t) } : {}),
  };
}
export function resumo(ip = '', conta = null) {
  const r = q.resumo.get(agora()), m = minerando(conta);
  return { lacradas: r.n, proxima: r.proxima, gratis: temGratis(quemE(ip)), minerando: m && { blocos: m.blocos, usadas: m.usadas, tem: m.tem } };
}
