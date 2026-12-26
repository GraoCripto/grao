import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

fs.mkdirSync(path.dirname(config.banco), { recursive: true });
export const db = new Database(config.banco);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
/** Gravação que não pode se perder nem se faltar energia: espera o disco confirmar antes de seguir.
 *  (No modo NORMAL, uma queda da máquina pode levar as últimas gravações.) Usar FORA de transação. */
export function gravarFirme(f) {
  db.pragma('synchronous = FULL');
  try { return f(); } finally { db.pragma('synchronous = NORMAL'); }
}

db.exec(`
CREATE TABLE IF NOT EXISTS blocos (
  numero INTEGER PRIMARY KEY,
  minuto INTEGER UNIQUE NOT NULL,
  recompensa TEXT NOT NULL,
  peso_total INTEGER NOT NULL,
  mineradores INTEGER NOT NULL,
  fechado_em INTEGER NOT NULL
);
-- trabalho de cada minerador em cada bloco, no formato compacto (ver "trabalho compacto" abaixo)
CREATE TABLE IF NOT EXISTS ids (id INTEGER PRIMARY KEY, conta TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS trab (
  bloco INTEGER NOT NULL,
  cid INTEGER NOT NULL,
  peso INTEGER NOT NULL,
  PRIMARY KEY (bloco, cid)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS trab_cid ON trab (cid, bloco);
CREATE TABLE IF NOT EXISTS contas (
  conta TEXT PRIMARY KEY,
  total TEXT NOT NULL DEFAULT '0',
  reciclado TEXT NOT NULL DEFAULT '0',
  atribuido TEXT NOT NULL DEFAULT '0',
  destino TEXT,
  blocos INTEGER NOT NULL DEFAULT 0,
  primeiro_bloco INTEGER,
  ultimo_bloco INTEGER
);
CREATE TABLE IF NOT EXISTS destinos (
  destino TEXT PRIMARY KEY,
  total TEXT NOT NULL DEFAULT '0'
);
CREATE TABLE IF NOT EXISTS epocas (
  numero INTEGER PRIMARY KEY,
  blocos INTEGER NOT NULL,
  distribuido TEXT NOT NULL,
  raiz TEXT NOT NULL,
  arvore TEXT NOT NULL,
  tx TEXT,
  criada_em INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS estado (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);
`);

// desafio de cada bloco guardado no próprio bloco: com isso o banco se basta para recalcular
// os hashes, mesmo que o SEGREDO do .env se perca (o desafio só é público depois do minuto)
if (!db.prepare("SELECT 1 FROM pragma_table_info('blocos') WHERE name = 'desafio'").get()) {
  db.exec('ALTER TABLE blocos ADD COLUMN desafio TEXT');
}

// âncora: hash do último bloco gravado no contrato junto com cada registro
if (!db.prepare("SELECT 1 FROM pragma_table_info('epocas') WHERE name = 'hash_bloco'").get()) {
  db.exec('ALTER TABLE epocas ADD COLUMN hash_bloco TEXT');
}

// hash encadeado de cada bloco (comum/hashbloco.js); bancos antigos ganham a coluna aqui
if (!db.prepare("SELECT 1 FROM pragma_table_info('blocos') WHERE name = 'hash'").get()) {
  db.exec('ALTER TABLE blocos ADD COLUMN hash TEXT');
}

// fase 4: compromisso das shares de cada bloco (comum/trabalho.js) e as próprias shares, para qualquer
// pessoa conferir o peso de cada minerador. nonces = os nonces aceitos, 8 bytes big-endian cada,
// em ordem crescente. Blocos de antes da fase 4 ficam com compromisso NULL (hash v1).
if (!db.prepare("SELECT 1 FROM pragma_table_info('blocos') WHERE name = 'compromisso'").get()) {
  db.exec('ALTER TABLE blocos ADD COLUMN compromisso TEXT');
}
db.exec(`CREATE TABLE IF NOT EXISTS shares (
  bloco INTEGER NOT NULL,
  cid INTEGER NOT NULL,
  t INTEGER NOT NULL,
  nonces BLOB NOT NULL,
  PRIMARY KEY (bloco, cid)
) WITHOUT ROWID`);

// ------------------------------------------------------------ trabalho compacto
// Uma linha por minerador por bloco é o que mais cresce no banco. Antes: endereço em texto e o
// ganho guardado (~200 bytes por linha). Agora: o endereço vira um número (tabela ids), a tabela
// não tem rowid, e o ganho NÃO é guardado, porque é sempre recalculável exatamente:
//   ganho = recompensa do bloco × peso ÷ peso total do bloco (arredondado para baixo)
// A visão `trabalho` (bloco, conta, peso) mantém as consultas legíveis.

/** Ganho de um minerador num bloco: a mesma conta feita ao fechar o bloco. */
export function ganhoDe(recompensa, peso, pesoTotal) {
  return ((BigInt(recompensa) * BigInt(peso)) / BigInt(pesoTotal)).toString();
}

const insId = db.prepare('INSERT OR IGNORE INTO ids (conta) VALUES (?)');
const lerId = db.prepare('SELECT id FROM ids WHERE conta = ?');
/** Número da conta (cria na primeira vez). */
export function idDe(conta) {
  insId.run(conta);
  return lerId.get(conta).id;
}

// bancos de antes do formato compacto: converte, conferindo que o ganho recalculado bate
// com o guardado em TODAS as linhas antes de apagar a tabela antiga
if (db.prepare("SELECT type FROM sqlite_master WHERE name = 'trabalho'").get()?.type === 'table') {
  const linhas = db.prepare('SELECT COUNT(*) n FROM trabalho').get().n;
  db.transaction(() => {
    for (const l of db.prepare('SELECT t.bloco, t.conta, t.peso, t.ganho, b.recompensa, b.peso_total FROM trabalho t JOIN blocos b ON b.numero = t.bloco').iterate()) {
      if (ganhoDe(l.recompensa, l.peso, l.peso_total) !== l.ganho) throw new Error(`migração cancelada: ganho do bloco ${l.bloco} / ${l.conta} não bate com o recalculado`);
    }
    db.exec('INSERT OR IGNORE INTO ids (conta) SELECT DISTINCT conta FROM trabalho ORDER BY conta');
    db.exec('INSERT INTO trab (bloco, cid, peso) SELECT t.bloco, i.id, t.peso FROM trabalho t JOIN ids i ON i.conta = t.conta');
    const novas = db.prepare('SELECT COUNT(*) n FROM trab').get().n;
    if (novas !== linhas) throw new Error(`migração cancelada: ${linhas} linhas antigas, ${novas} novas`);
    db.exec('DROP TABLE trabalho');
  })();
  db.exec('VACUUM');
  console.log(`trabalho convertido para o formato compacto: ${linhas} linhas, ganho conferido em todas`);
}
db.exec('CREATE VIEW IF NOT EXISTS trabalho AS SELECT t.bloco AS bloco, i.conta AS conta, t.peso AS peso FROM trab t JOIN ids i ON i.id = t.cid');

const lerEstadoStmt = db.prepare('SELECT valor FROM estado WHERE chave = ?');
const gravarEstadoStmt = db.prepare('INSERT INTO estado (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor');

export function lerEstado(chave, padrao) {
  const r = lerEstadoStmt.get(chave);
  return r ? r.valor : padrao;
}
export function gravarEstado(chave, valor) {
  gravarEstadoStmt.run(chave, String(valor));
}
