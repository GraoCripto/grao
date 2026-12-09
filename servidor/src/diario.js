// Diário público dos registros (auditoria A2/M5, fase 3).
//
// Os blocos sozinhos não bastam para chegar à raiz gravada no contrato: três coisas mudam quem recebe
// o quê fora dos blocos (o vínculo identidade → carteira, a divisão do reciclado e a passagem de saldo
// de uma identidade ligada depois). Cada mudança dessas vira uma linha deste diário, gravada na MESMA
// transação do banco que a faz. Quando um registro é confirmado na rede, as linhas abertas passam a
// ser dele e vão para o arquivo público (registros/<n>.json, formato grao-registro-v2). Com os blocos
// + o diário + os eventos da rede, qualquer pessoa refaz a raiz sozinha (comum/conferir.js).
//
// Tipos de linha (campo `t`):
//   vinculo     { conta, destino, ordem, mensagem, assinatura }   (assinatura null: vínculo de antes
//               da fase 3, conferido na hora mas não guardado)
//   reciclado   { naRede, antes, desde, ate, pesoTotal, partes: [[conta, parte]] }
//   atribuicao  { ate, linhas: [[conta, destino, valor]] }
//   etapa1      { conta, folha, sacado }      a folha da identidade cai para o que ela já sacou
//   etapa2      { conta, valor, lido, sacado, destino, resto }
import { db } from './db.js';

db.exec(`CREATE TABLE IF NOT EXISTS diario (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  epoca INTEGER,             -- NULL até o registro que inclui a linha ser confirmado na rede
  dados TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS diario_epoca ON diario (epoca);
CREATE TABLE IF NOT EXISTS vinculos (
  conta TEXT NOT NULL,
  ordem INTEGER NOT NULL,     -- 1, 2, 3…: uma assinatura só vale para o número seguinte ao último
  destino TEXT NOT NULL,
  mensagem TEXT,
  assinatura TEXT,
  em INTEGER NOT NULL,
  PRIMARY KEY (conta, ordem)
);`);

const inserir = db.prepare('INSERT INTO diario (epoca, dados) VALUES (NULL, ?)');
/** Acrescenta uma linha ao diário aberto. Chamar DENTRO da transação que faz a mudança. */
export function anotar(t, dados) {
  inserir.run(JSON.stringify({ t, ...dados }));
}
const fecharStmt = db.prepare('UPDATE diario SET epoca = ? WHERE epoca IS NULL');
/** As linhas abertas passam a ser do registro `epoca`. Chamar na transação que grava o registro. */
export function fecharDiario(epoca) { fecharStmt.run(epoca); }
const doRegistro = db.prepare('SELECT dados FROM diario WHERE epoca = ? ORDER BY id');
export function diarioDoRegistro(epoca) { return doRegistro.all(epoca).map((r) => JSON.parse(r.dados)); }
/** Primeiro registro que tem diário (os anteriores são do formato v1). */
export function primeiroComDiario() {
  return Number(db.prepare("SELECT valor FROM estado WHERE chave = 'diario_desde_registro'").get()?.valor || 0) || null;
}

export function mensagemVinculo(conta, destino, ordem) {
  const base = `Grão: enviar o GRAO minerado por ${conta} para ${destino}`;
  return ordem ? `${base} (vínculo nº ${ordem})` : base;
}
const ultimoVinculo = db.prepare('SELECT * FROM vinculos WHERE conta = ? ORDER BY ordem DESC LIMIT 1');
export function vinculoDe(conta) { return ultimoVinculo.get(conta) || null; }
const novoVinculo = db.prepare('INSERT INTO vinculos (conta, ordem, destino, mensagem, assinatura, em) VALUES (?, ?, ?, ?, ?, ?)');
const gravarDestino = db.prepare('INSERT INTO contas (conta, destino) VALUES (?, ?) ON CONFLICT(conta) DO UPDATE SET destino = excluded.destino');
/** Grava um vínculo já conferido (assinatura válida e ordem certa) e anota no diário. */
export const gravarVinculo = db.transaction((conta, destino, ordem, mensagem, assinatura) => {
  novoVinculo.run(conta, ordem, destino, mensagem, assinatura, Math.floor(Date.now() / 1000));
  gravarDestino.run(conta, destino);
  anotar('vinculo', { conta, destino, ordem, mensagem, assinatura });
});

// Partida: o diário começa no registro seguinte ao último já publicado. Os vínculos feitos antes
// (com a assinatura conferida na hora, mas não guardada) entram no diário como "anteriores".
export const iniciarDiario = db.transaction(() => {
  if (db.prepare("SELECT 1 FROM estado WHERE chave = 'diario_desde_registro'").get()) return;
  const ultima = db.prepare('SELECT COALESCE(MAX(numero), 0) n FROM epocas').get().n;
  db.prepare("INSERT INTO estado (chave, valor) VALUES ('diario_desde_registro', ?)").run(String(ultima + 1));
  // ponto de partida: o estado do banco no começo do diário (quem a ferramenta de conferência
  // confere contra o último registro v1 e contra os blocos)
  const lerEst = (k, p) => db.prepare('SELECT valor FROM estado WHERE chave = ?').get(k)?.valor ?? p;
  anotar('inicio', {
    registro: ultima,
    blocosPublicados: Number(lerEst('blocos_publicados', '0')),
    recicladoDistribuido: lerEst('reciclado_distribuido', '0'),
    contas: db.prepare("SELECT conta, total, reciclado, atribuido, destino FROM contas ORDER BY conta").all().map((c) => [c.conta, c.total, c.reciclado, c.atribuido, c.destino]),
    destinos: db.prepare("SELECT destino, total FROM destinos WHERE total != '0' ORDER BY destino").all().map((d) => [d.destino, d.total]),
    mudancas: (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'mudancas'").get() ? db.prepare('SELECT conta, valor, lido, epoca FROM mudancas ORDER BY conta').all() : []).map((m) => [m.conta, m.valor, m.lido, m.epoca]),
  });
  for (const c of db.prepare('SELECT conta, destino FROM contas WHERE destino IS NOT NULL AND destino != conta').all()) {
    novoVinculo.run(c.conta, 1, c.destino, mensagemVinculo(c.conta, c.destino), null, Math.floor(Date.now() / 1000));
    anotar('vinculo', { conta: c.conta, destino: c.destino, ordem: 1, mensagem: mensagemVinculo(c.conta, c.destino), assinatura: null });
  }
});
iniciarDiario();
