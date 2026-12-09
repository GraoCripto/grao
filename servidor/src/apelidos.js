// Apelido no ranking (ver comum/apelido.js): pagamentos de queima 100% com "GRAO-NOME:" viram o nome
// do endereço que pagou. Chamado pelo processamento das mensagens (mensagens.js), que lê cada
// pagamento de queima uma vez só.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';
import { db } from './db.js';
import { limparNome, chaveDoNome, PREFIXO_NOME, MIN_NOME, MAX_NOME } from '../../comum/apelido.js';
import { textoDaTransacao, precisaRevisao } from '../../comum/mensagem.js';
import { refDoNome } from '../../comum/apelido.js';

const WEI = 10n ** 18n;
export const PRECO_APELIDO = BigInt(Math.round(Number(process.env.PRECO_APELIDO || 5_000))) * WEI;

db.exec(`
CREATE TABLE IF NOT EXISTS apelidos (
  tx TEXT NOT NULL,
  log INTEGER NOT NULL,
  conta TEXT NOT NULL,      -- quem pagou: é dele o nome
  nome TEXT,                -- null quando o pagamento não virou nome
  chave TEXT,               -- nome sem acento/maiúscula/espaço, para não repetir
  valor TEXT NOT NULL,
  erro TEXT,                -- abaixo-do-preco, em-uso, reservado, curto, ...
  criado_em INTEGER NOT NULL,
  oculto INTEGER NOT NULL DEFAULT 0, -- 0 aparece, 1 escondido pelo moderador, 2 esperando aprovação
  PRIMARY KEY (tx, log)
);
CREATE INDEX IF NOT EXISTS apelidos_conta ON apelidos (conta);
`);

// nome atual de cada conta = o último pagamento válido dela
const qAtuais = db.prepare(`SELECT a.* FROM apelidos a WHERE a.erro IS NULL AND a.rowid = (SELECT MAX(b.rowid) FROM apelidos b WHERE b.conta = a.conta AND b.erro IS NULL)`);
const qAtualDa = db.prepare('SELECT * FROM apelidos WHERE conta = ? AND erro IS NULL ORDER BY rowid DESC LIMIT 1');
const qDoPagador = db.prepare('SELECT * FROM apelidos WHERE conta = ? ORDER BY rowid DESC LIMIT 20');
const inserir = db.prepare('INSERT OR IGNORE INTO apelidos (tx, log, conta, nome, chave, valor, erro, criado_em, oculto) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');

/** Dono atual de um nome (pela chave), ou null. */
function donoDaChave(chave) {
  return qAtuais.all().find((a) => a.chave === chave)?.conta || null;
}

// qualquer texto que bata com o código "GRAO-NOME:" (mesmo inválido) mostra que o pagamento era de nome
const REGRA_CRUA = { limpar: (x) => ({ texto: x }), ref: refDoNome };

/**
 * Se o pagamento p (linha de pagamentos) é de apelido, grava o resultado e devolve true.
 * input: dados da transação.
 */
export function tratarApelido(p, input) {
  const cru = textoDaTransacao(input, p.ref, REGRA_CRUA);
  if (!cru.texto) return false;
  let nome = null, chave = null, erro = null, oculto = 0;
  const limpo = limparNome(cru.texto);
  if (limpo.erro) erro = limpo.erro;
  else if (limpo.texto !== cru.texto) erro = 'nao-normalizado';
  else if (BigInt(p.valor) < PRECO_APELIDO) erro = 'abaixo-do-preco';
  else {
    chave = chaveDoNome(limpo.texto);
    const dono = donoDaChave(chave);
    if (dono && dono !== p.pagador) erro = 'em-uso';
    else { nome = limpo.texto; oculto = precisaRevisao(nome) ? 2 : 0; }
  }
  inserir.run(p.tx, p.log, p.pagador, nome, nome ? chave : null, p.valor, erro, Math.floor(Date.now() / 1000), oculto);
  if (nome) {
    console.log(`apelido novo: ${p.pagador} agora é ${JSON.stringify(nome)}${oculto ? ' (esperando aprovação)' : ''}`);
    avisar({ tx: p.tx, log: p.log, nome, conta: p.pagador, valor: p.valor, oculto });
  } else console.log(`pagamento de apelido recusado (${erro}): ${p.tx}`);
  return true;
}

const publico = (a) => ({ conta: a.conta, nome: a.oculto ? null : a.nome, oculto: a.oculto === 1, emRevisao: a.oculto === 2, desde: a.criado_em });

/** Nomes que aparecem no site: { conta: nome }. */
export function mapaDeApelidos() {
  const m = {};
  for (const a of qAtuais.all()) if (!a.oculto) m[a.conta] = a.nome;
  return m;
}

/** Resposta de /api/apelidos. */
export function resumoApelidos({ nome, conta } = {}) {
  const r = { preco: PRECO_APELIDO.toString(), prefixo: PREFIXO_NOME, min: MIN_NOME, max: MAX_NOME, contrato: config.contrato, chainId: config.chainId };
  r.lista = qAtuais.all().filter((a) => !a.oculto).sort((a, b) => b.criado_em - a.criado_em).map(publico);
  if (nome != null) {
    const l = limparNome(nome);
    const dono = l.texto ? donoDaChave(chaveDoNome(l.texto)) : null;
    r.consulta = l.erro ? { livre: false, erro: l.erro } : { livre: !dono || dono === conta, erro: dono && dono !== conta ? 'em-uso' : null, seu: !!dono && dono === conta };
  }
  if (conta) {
    const atual = qAtualDa.get(conta);
    r.atual = atual ? publico(atual) : null;
    if (atual?.oculto === 2) r.atual.nomePendente = atual.nome; // o próprio dono vê o nome que está esperando
    r.doPagador = qDoPagador.all(conta).map((a) => ({ tx: a.tx, nome: a.nome, erro: a.erro, emRevisao: a.oculto === 2, oculto: a.oculto === 1 }));
  }
  return r;
}

// ---------------------------------------------------------------- moderação

export const tokenApelido = (tx, log, acao) =>
  createHmac('sha256', config.segredo).update(`moderar-nome:${tx}:${log}:${acao}`).digest('hex').slice(0, 32);
const ACOES = { aprovar: 0, esconder: 1 };
const qUm = db.prepare('SELECT * FROM apelidos WHERE tx = ? AND log = ? AND nome IS NOT NULL');
const mudar = db.prepare('UPDATE apelidos SET oculto = ? WHERE tx = ? AND log = ?');

export function moderarApelido(tx, log, acao, token) {
  if (!(acao in ACOES)) throw Object.assign(new Error('ação desconhecida'), { status: 400 });
  const certo = Buffer.from(tokenApelido(String(tx).toLowerCase(), Number(log), acao));
  const veio = Buffer.from(String(token || ''));
  if (veio.length !== certo.length || !timingSafeEqual(veio, certo)) throw Object.assign(new Error('link inválido'), { status: 403 });
  const a = qUm.get(String(tx).toLowerCase(), Number(log));
  if (!a) throw Object.assign(new Error('apelido não encontrado'), { status: 404 });
  mudar.run(ACOES[acao], a.tx, a.log);
  return { ...a, oculto: ACOES[acao] };
}

const SITE = (process.env.SITE_URL || 'https://graocripto.com.br').replace(/\/$/, '');
const linkModeracao = (a, acao) => `${SITE}/api/moderar?tipo=nome&tx=${a.tx}&log=${a.log}&acao=${acao}&t=${tokenApelido(a.tx, a.log, acao)}`;

function avisar(a) {
  const url = process.env.NTFY;
  if (!url) return;
  const emRevisao = a.oculto === 2;
  const corpo = `${a.conta.slice(0, 6)}…${a.conta.slice(-4)} agora se chama "${a.nome}" (queimou ${(BigInt(a.valor) / WEI).toLocaleString('pt-BR')} GRAO)`
    + (emRevisao ? '\n\nESPERANDO APROVAÇÃO: tem link, número ou endereço. Só aparece no site depois de aprovado.' : '\n\nJá aparece no ranking. Se for ofensivo, esconda.');
  const acoes = [
    ...(emRevisao ? [`http, Aprovar, ${linkModeracao(a, 'aprovar')}, method=POST, clear=true`] : []),
    `http, Esconder, ${linkModeracao(a, 'esconder')}, method=POST, clear=true`,
  ].join('; ');
  fetch(url, {
    method: 'POST',
    body: corpo,
    headers: { Title: emRevisao ? 'Grao: apelido esperando aprovacao' : 'Grao: apelido novo', Priority: emRevisao ? 'high' : 'default', Tags: 'label', Actions: acoes },
    signal: AbortSignal.timeout(20_000),
  }).catch((e) => console.error('ntfy do apelido falhou:', e.message));
}
