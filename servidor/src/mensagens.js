// Mensagem no bloco (ver comum/mensagem.js): transforma pagamentos de queima 100% com texto
// em mensagens ligadas a um bloco. Roda depois de cada leitura de pagamentos.
import { config } from './config.js';
import { db, lerEstado } from './db.js';
import { leitor } from './publicacao.js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { textoDaTransacao, precisaRevisao, separarAgenda, PREFIXO, MAX_CARACTERES, AGENDA_MAX_BLOCOS } from '../../comum/mensagem.js';
import { tratarApelido } from './apelidos.js';
import './queimas.js';

const WEI = 10n ** 18n;
export const PRECO = BigInt(Math.round(Number(process.env.PRECO_MENSAGEM || 10_000))) * WEI;
const ZERO = '0x0000000000000000000000000000000000000000';

db.exec(`
CREATE TABLE IF NOT EXISTS mensagens (
  tx TEXT NOT NULL,
  log INTEGER NOT NULL,
  ref TEXT NOT NULL,
  pagador TEXT NOT NULL,
  valor TEXT NOT NULL,
  texto TEXT,              -- null quando o pagamento não virou mensagem
  erro TEXT,               -- por que não virou (sem-texto, ref, abaixo-do-preco, ...)
  bloco INTEGER,           -- bloco em que a mensagem aparece
  lida_em INTEGER NOT NULL,
  oculta INTEGER NOT NULL DEFAULT 0, -- 0 aparece, 1 escondida pelo moderador, 2 esperando aprovação (o GRAO continua queimado)
  PRIMARY KEY (tx, log)
);
CREATE INDEX IF NOT EXISTS mensagens_bloco ON mensagens (bloco);
`);
// bloco que a pessoa escolheu ("@<bloco>:" no começo do texto gravado; ver comum/mensagem.js)
if (!db.prepare('PRAGMA table_info(mensagens)').all().some((c) => c.name === 'pedido')) db.exec('ALTER TABLE mensagens ADD COLUMN pedido INTEGER');

// candidatos: pagamentos que queimaram tudo, sem recebedor, e ainda não foram processados
// (apelidos usam o mesmo tipo de pagamento, com outro código: ver apelidos.js; as queimas da Fazenda e
// da Cápsula têm o código registrado antes: ver queimas.js)
const qCandidatos = db.prepare(`SELECT p.* FROM pagamentos p LEFT JOIN mensagens m ON m.tx = p.tx AND m.log = p.log
  LEFT JOIN apelidos a ON a.tx = p.tx AND a.log = p.log
  WHERE m.tx IS NULL AND a.tx IS NULL AND p.ref NOT IN (SELECT ref FROM refs_internas) AND p.recebedor = ? AND p.para_mineradores = '0' AND p.queimado = p.valor ORDER BY p.bloco, p.log LIMIT 20`);
const qOcupado = db.prepare('SELECT 1 FROM mensagens WHERE bloco = ? AND texto IS NOT NULL');
const qOcupados = db.prepare('SELECT bloco FROM mensagens WHERE texto IS NOT NULL AND bloco > ? ORDER BY bloco LIMIT 2000');

/**
 * Em que bloco a mensagem fica: o escolhido, se ainda não saiu, está livre e é até AGENDA_MAX_BLOCOS à
 * frente; ocupado, o próximo livre depois dele; sem escolha, já passado ou longe demais, o próximo
 * livre depois do último bloco fechado. Uma mensagem por bloco.
 */
export function blocoPara(pedido, ultimo = Number(lerEstado('ultimo_bloco', '0'))) {
  let b = pedido && pedido > ultimo && pedido <= ultimo + AGENDA_MAX_BLOCOS ? pedido : ultimo + 1;
  while (qOcupado.get(b)) b++;
  return b;
}
const inserir = db.prepare(`INSERT OR IGNORE INTO mensagens (tx, log, ref, pagador, valor, texto, erro, bloco, lida_em, oculta, pedido) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const qDoBloco = db.prepare('SELECT * FROM mensagens WHERE bloco = ? AND texto IS NOT NULL');
const qRecentes = db.prepare('SELECT * FROM mensagens WHERE texto IS NOT NULL ORDER BY bloco DESC LIMIT ?');
const qRecusadas = db.prepare('SELECT * FROM mensagens WHERE texto IS NULL ORDER BY lida_em DESC LIMIT 20');
const qDoPagador = db.prepare('SELECT * FROM mensagens WHERE pagador = ? ORDER BY lida_em DESC LIMIT 20');

let processando = false;
/** Processa os pagamentos novos. Devolve as mensagens aceitas. */
export async function processarMensagens() {
  if (processando) return [];
  processando = true;
  const aceitas = [];
  try {
    for (const p of qCandidatos.all(ZERO)) {
      let texto = null, erro = null;
      const tx = await leitor.getTransaction({ hash: p.tx });
      if (tratarApelido(p, tx.input)) continue; // era um apelido, não mensagem
      if (BigInt(p.valor) < PRECO) erro = 'abaixo-do-preco';
      else {
        ({ texto, erro } = textoDaTransacao(tx.input, p.ref));
        if (erro) texto = null;
      }
      // o bloco escolhido ("@<bloco>:") ou o próximo livre (uma mensagem por bloco)
      let bloco = null, pedido = null;
      if (texto) {
        ({ texto, bloco: pedido } = separarAgenda(texto));
        bloco = blocoPara(pedido);
      }
      const oculta = texto && precisaRevisao(texto) ? 2 : 0;
      inserir.run(p.tx, p.log, p.ref, p.pagador, p.valor, texto, erro, bloco, Math.floor(Date.now() / 1000), oculta, pedido);
      if (texto) {
        aceitas.push({ texto, bloco, tx: p.tx });
        avisar({ tx: p.tx, log: p.log, texto, bloco, pagador: p.pagador, valor: p.valor, oculta });
      }
    }
  } finally {
    processando = false;
  }
  return aceitas;
}

// Pagamentos recusados por causa do texto são conferidos de novo quando o servidor liga: se a
// leitura do texto melhorou (ex.: carteiras de conta inteligente, 07/12/2026), viram mensagem
// no próximo bloco livre, pela mesma regra de qualquer outra.
const qRecusadasTexto = db.prepare(`SELECT * FROM mensagens WHERE texto IS NULL AND erro IN ('sem-texto','utf8','nao-normalizado','ref','caractere','longo','vazio')`);
const aceitar = db.prepare('UPDATE mensagens SET texto = ?, erro = NULL, bloco = ?, oculta = ?, pedido = ? WHERE tx = ? AND log = ? AND texto IS NULL');
export async function reverRecusadas() {
  const aceitas = [];
  for (const m of qRecusadasTexto.all()) {
    const tx = await leitor.getTransaction({ hash: m.tx });
    const lido = textoDaTransacao(tx.input, m.ref);
    if (!lido.texto) continue;
    const { texto, bloco: pedido } = separarAgenda(lido.texto);
    const bloco = blocoPara(pedido);
    const oculta = precisaRevisao(texto) ? 2 : 0;
    aceitar.run(texto, bloco, oculta, pedido, m.tx, m.log);
    aceitas.push({ texto, bloco, tx: m.tx });
    avisar({ tx: m.tx, log: m.log, texto, bloco, pagador: m.pagador, valor: m.valor, oculta });
  }
  return aceitas;
}

const publica = (m, ultimo) => ({
  bloco: m.bloco,
  texto: m.oculta ? null : m.texto,
  oculta: !!m.oculta,
  emRevisao: m.oculta === 2, // esperando aprovação (tem link, número ou endereço)
  pagador: m.pagador,
  queimado: m.valor,
  tx: m.tx,
  esperando: m.bloco > ultimo, // o bloco ainda não saiu
  pedido: m.pedido ?? null, // bloco que a pessoa escolheu (se escolheu)
});

/** Mensagem de um bloco (só se o bloco já existe). */
export function mensagemDoBloco(numero) {
  const m = qDoBloco.get(numero);
  return m ? publica(m, Number(lerEstado('ultimo_bloco', '0'))) : null;
}

/** Resumo para a página: preço, regras, fila e as últimas mensagens. */
export function resumoMensagens(limite = 50, pagador = null) {
  const ultimo = Number(lerEstado('ultimo_bloco', '0'));
  const ocupados = qOcupados.all(ultimo).map((r) => r.bloco);
  return {
    preco: PRECO.toString(),
    prefixo: PREFIXO,
    maxCaracteres: MAX_CARACTERES,
    contrato: config.contrato,
    chainId: config.chainId,
    ultimoBloco: ultimo,
    proximoBloco: blocoPara(null, ultimo),
    agendaMaxBlocos: AGENDA_MAX_BLOCOS,
    ocupados, // blocos à frente que já têm mensagem (a página mostra para onde a escolhida vai)
    naFila: ocupados.filter((b) => b < blocoPara(null, ultimo)).length, // antes do próximo livre (as agendadas mais longe não contam)
    mensagens: qRecentes.all(Math.min(200, limite)).map((m) => publica(m, ultimo)),
    recusadas: qRecusadas.all().map((m) => ({ tx: m.tx, pagador: m.pagador, queimado: m.valor, erro: m.erro })),
    ...(pagador ? { doPagador: qDoPagador.all(pagador).map((m) => (m.texto ? publica(m, ultimo) : { tx: m.tx, erro: m.erro, queimado: m.valor })) } : {}),
  };
}

// ---------------------------------------------------------------- moderação

// O link de cada botão do aviso vale só para aquela mensagem e aquela ação (assinado com o SEGREDO).
export const tokenModeracao = (tx, log, acao) =>
  createHmac('sha256', config.segredo).update(`moderar:${tx}:${log}:${acao}`).digest('hex').slice(0, 32);
const ACOES = { aprovar: 0, esconder: 1 };
const qUma = db.prepare('SELECT * FROM mensagens WHERE tx = ? AND log = ? AND texto IS NOT NULL');
const mudar = db.prepare('UPDATE mensagens SET oculta = ? WHERE tx = ? AND log = ?');

/** Aprova ou esconde uma mensagem, se o token bater. Devolve a mensagem atualizada ou lança erro. */
export function moderar(tx, log, acao, token) {
  if (!(acao in ACOES)) throw Object.assign(new Error('ação desconhecida'), { status: 400 });
  const certo = Buffer.from(tokenModeracao(String(tx).toLowerCase(), Number(log), acao));
  const veio = Buffer.from(String(token || ''));
  if (veio.length !== certo.length || !timingSafeEqual(veio, certo)) throw Object.assign(new Error('link inválido'), { status: 403 });
  const m = qUma.get(String(tx).toLowerCase(), Number(log));
  if (!m) throw Object.assign(new Error('mensagem não encontrada'), { status: 404 });
  mudar.run(ACOES[acao], m.tx, m.log);
  return { ...m, oculta: ACOES[acao] };
}

const SITE = (process.env.SITE_URL || 'https://graocripto.com.br').replace(/\/$/, '');
const linkModeracao = (m, acao) => `${SITE}/api/moderar?tx=${m.tx}&log=${m.log}&acao=${acao}&t=${tokenModeracao(m.tx, m.log, acao)}`;

/** Aviso no celular (ntfy) a cada mensagem nova, com botões para aprovar ou esconder. */
function avisar(m) {
  const url = process.env.NTFY;
  if (!url) return;
  const emRevisao = m.oculta === 2;
  const grao = (BigInt(m.valor) / WEI).toLocaleString('pt-BR');
  const corpo = `"${m.texto}"\n\nbloco #${m.bloco} · ${m.pagador.slice(0, 6)}…${m.pagador.slice(-4)} · queimou ${grao} GRAO`
    + (emRevisao ? '\n\nESPERANDO APROVAÇÃO: tem link, número ou endereço. Só aparece no site depois de aprovada.' : '\n\nJá está no site. Se for ofensiva, esconda.');
  const acoes = [
    ...(emRevisao ? [`http, Aprovar, ${linkModeracao(m, 'aprovar')}, method=POST, clear=true`] : []),
    `http, Esconder, ${linkModeracao(m, 'esconder')}, method=POST, clear=true`,
  ].join('; ');
  fetch(url, {
    method: 'POST',
    body: corpo,
    headers: { Title: emRevisao ? 'Grao: mensagem esperando aprovacao' : 'Grao: mensagem nova no bloco', Priority: emRevisao ? 'high' : 'default', Tags: 'speech_balloon', Actions: acoes },
    signal: AbortSignal.timeout(20_000),
  }).catch((e) => console.error('ntfy da mensagem falhou:', e.message));
}
