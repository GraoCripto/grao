// Comunidade: o fórum do site. Ler é aberto; para escrever, a pessoa prova que é dona de uma carteira
// que já minerou (assina uma mensagem, sem senha e sem e-mail). Texto suspeito (link, carteira,
// telefone, palavras de golpe) só aparece depois de aprovado pelos botões do aviso no celular.
import { createHmac, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { verifyMessage, isAddress } from 'viem';
import { config } from './config.js';
import { db } from './db.js';
import { mapaDeApelidos } from './apelidos.js';
import { SECOES, mensagemEntrar, limparTitulo, limparCorpo, precisaRevisaoComunidade } from '../../comum/comunidade.js';

const env = process.env;
const cfg = {
  sessaoS: 30 * 86400,
  intervaloS: Number(env.COMUNIDADE_INTERVALO_S || 20), // entre uma postagem e outra da mesma carteira
  topicosDia: Number(env.COMUNIDADE_TOPICOS_DIA || 5),
  postsDia: Number(env.COMUNIDADE_POSTS_DIA || 40), // por carteira, contando os assuntos
  ipDia: Number(env.COMUNIDADE_IP_DIA || 60),
  revisaoMax: Number(env.COMUNIDADE_REVISAO_MAX || 3), // quantos uma carteira pode ter esperando aprovação
  avisosHora: Number(env.COMUNIDADE_AVISOS_HORA || 30), // avisos no celular por hora
  porPagina: 20,
};

// oculto: 0 aparece, 1 escondido pelo moderador, 2 esperando aprovação, 3 apagado por quem escreveu
// (nesse caso o texto é apagado de verdade). topico null = a linha é o próprio assunto.
db.exec(`
CREATE TABLE IF NOT EXISTS comunidade_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  topico INTEGER,
  secao TEXT,
  idioma TEXT,
  titulo TEXT,
  texto TEXT NOT NULL,
  conta TEXT NOT NULL,
  criado_em INTEGER NOT NULL,
  oculto INTEGER NOT NULL DEFAULT 0,
  fixado INTEGER NOT NULL DEFAULT 0,
  fechado INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS comunidade_topico ON comunidade_posts (topico, id);
CREATE INDEX IF NOT EXISTS comunidade_conta ON comunidade_posts (conta, criado_em);
CREATE TABLE IF NOT EXISTS comunidade_contas (
  conta TEXT PRIMARY KEY,
  ultimo_pedido INTEGER NOT NULL DEFAULT 0, -- hora assinada no último login (não dá para repetir)
  bloqueada INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS comunidade_sessoes (
  hash TEXT PRIMARY KEY,   -- sha256 do código da sessão (o código mesmo só existe no navegador)
  conta TEXT NOT NULL,
  vence_em INTEGER NOT NULL
);
`);

class Recusa extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }
const agora = () => Math.floor(Date.now() / 1000);
const sha = (x) => createHash('sha256').update(x).digest('hex');
const ehCriador = (conta) => Boolean(config.criador) && conta === config.criador;

let diasDe = () => 0;
/** O index.js empresta a conta de dias minerados (a mesma do ranking). */
export function ligarComunidade({ dias }) { diasDe = dias; }

// ------------------------------------------------------------------ quem é quem
const qConta = db.prepare('SELECT conta, blocos, primeiro_bloco FROM contas WHERE conta = ? AND blocos > 0');
const qPeloDestino = db.prepare('SELECT conta, blocos, primeiro_bloco FROM contas WHERE destino = ? AND blocos > 0 ORDER BY blocos DESC LIMIT 1');
/** A linha de mineração da carteira: ela mesma, ou a identidade que manda o GRAO para ela. */
export const mineradora = (conta) => qConta.get(conta) || qPeloDestino.get(conta) || null;

/** Dias diferentes em que a carteira minerou (a mesma conta do ranking). */
export const diasMinerados = (conta) => { const m = mineradora(conta); return m ? diasDe(m.conta) : 0; };

function autor(conta, nomes) {
  const m = mineradora(conta);
  return { conta, nome: nomes[conta] || null, criador: ehCriador(conta), blocos: m?.blocos || 0, primeiroBloco: m?.primeiro_bloco || null, dias: m ? diasDe(m.conta) : 0 };
}

// --------------------------------------------------------------------- sessão
const qLigacao = db.prepare('SELECT * FROM comunidade_contas WHERE conta = ?');
const gravarPedido = db.prepare('INSERT INTO comunidade_contas (conta, ultimo_pedido) VALUES (?, ?) ON CONFLICT(conta) DO UPDATE SET ultimo_pedido = excluded.ultimo_pedido');
const bloquear = db.prepare('INSERT INTO comunidade_contas (conta, bloqueada) VALUES (?, ?) ON CONFLICT(conta) DO UPDATE SET bloqueada = excluded.bloqueada');
const novaSessao = db.prepare('INSERT INTO comunidade_sessoes (hash, conta, vence_em) VALUES (?, ?, ?)');
const qSessao = db.prepare('SELECT conta FROM comunidade_sessoes WHERE hash = ? AND vence_em > ?');
const fimSessao = db.prepare('DELETE FROM comunidade_sessoes WHERE hash = ?');
const fimSessoesDe = db.prepare('DELETE FROM comunidade_sessoes WHERE conta = ?');
const limparSessoes = db.prepare('DELETE FROM comunidade_sessoes WHERE vence_em <= ?');

export async function entrar({ conta, quando, assinatura } = {}) {
  if (!isAddress(conta || '', { strict: false })) throw new Recusa('endereço inválido');
  const c = conta.toLowerCase();
  const q = Number(quando);
  if (!Number.isSafeInteger(q) || Math.abs(agora() - q) > 600) throw new Recusa('a assinatura venceu; tente de novo');
  if (!/^0x[0-9a-fA-F]{130}$/.test(assinatura || '')) throw new Recusa('assinatura inválida');
  const ok = await verifyMessage({ address: c, message: mensagemEntrar(c, q), signature: assinatura }).catch(() => false);
  if (!ok) throw new Recusa('a assinatura não é dessa carteira', 403);
  const antes = qLigacao.get(c); // conferido depois da espera da assinatura: dois pedidos iguais não passam juntos
  if (antes && q <= antes.ultimo_pedido) throw new Recusa('pedido repetido ou antigo; tente de novo', 409);
  if (antes?.bloqueada) throw new Recusa('esta carteira foi bloqueada na Comunidade', 403);
  if (!mineradora(c) && !ehCriador(c)) throw new Recusa('para escrever, a carteira precisa ter minerado pelo menos um bloco', 403);
  gravarPedido.run(c, q);
  limparSessoes.run(agora());
  const codigo = randomBytes(32).toString('hex');
  novaSessao.run(sha(codigo), c, agora() + cfg.sessaoS);
  return { codigo, eu: autor(c, mapaDeApelidos()) };
}

const codigoDe = (cabecalho) => /^Bearer ([0-9a-f]{64})$/.exec(cabecalho || '')?.[1] || null;
/** Conta da sessão (cabeçalho authorization) ou null. */
export function quemEh(cabecalho) {
  const codigo = codigoDe(cabecalho);
  return codigo ? qSessao.get(sha(codigo), agora())?.conta || null : null;
}
export function sair(cabecalho) {
  const codigo = codigoDe(cabecalho);
  if (codigo) fimSessao.run(sha(codigo));
  return { ok: true };
}

// --------------------------------------------------------------------- leitura
// Cada um vê o que está público e mais o que ele mesmo escreveu e espera aprovação. O criador vê o
// que espera aprovação e o que está escondido, para poder resolver ali mesmo.
const VISIVEL = "(p.oculto = 0 OR (p.oculto = 2 AND p.conta = @eu) OR (p.oculto IN (1, 2) AND @criador = 1))";
// assunto apagado por quem abriu continua na lista se tiver resposta de outra pessoa
const LISTAVEL = `(${VISIVEL} OR (p.oculto = 3 AND EXISTS (SELECT 1 FROM comunidade_posts x WHERE x.topico = p.id AND x.oculto = 0)))`;
const SELECAO = `SELECT p.*,
  (SELECT COUNT(*) FROM comunidade_posts r WHERE r.topico = p.id AND r.oculto = 0) AS respostas,
  (SELECT r.conta FROM comunidade_posts r WHERE r.topico = p.id AND r.oculto = 0 ORDER BY r.id DESC LIMIT 1) AS ultima_conta,
  COALESCE((SELECT MAX(r.criado_em) FROM comunidade_posts r WHERE r.topico = p.id AND r.oculto = 0), p.criado_em) AS ultimo_em
  FROM comunidade_posts p WHERE p.topico IS NULL`;
const qLista = db.prepare(`${SELECAO} AND ${LISTAVEL} AND (@secao IS NULL OR p.secao = @secao) ORDER BY p.fixado DESC, ultimo_em DESC, p.id DESC LIMIT @limite OFFSET @pular`);
const qQuantos = db.prepare(`SELECT COUNT(*) n FROM comunidade_posts p WHERE p.topico IS NULL AND ${LISTAVEL} AND (@secao IS NULL OR p.secao = @secao)`);
const qPorSecao = db.prepare('SELECT secao, COUNT(*) n FROM comunidade_posts WHERE topico IS NULL AND oculto = 0 GROUP BY secao');
const qTopico = db.prepare(`${SELECAO} AND p.id = @id AND ${LISTAVEL}`);
const qRespostas = db.prepare(`SELECT p.* FROM comunidade_posts p WHERE p.topico = @id AND ${VISIVEL} ORDER BY p.id LIMIT 1000`);
const qUltimas = db.prepare(`${SELECAO} AND p.oculto = 0 ORDER BY ultimo_em DESC, p.id DESC LIMIT ?`);
const qPost = db.prepare('SELECT * FROM comunidade_posts WHERE id = ?');

const situacao = (p) => ['publico', 'escondido', 'em-revisao', 'apagado'][p.oculto];
const post = (p, nomes) => ({ id: p.id, texto: p.oculto === 3 ? null : p.texto, autor: p.oculto === 3 ? null : autor(p.conta, nomes), criadoEm: p.criado_em, situacao: situacao(p) });
const assunto = (p, nomes) => ({
  id: p.id, secao: p.secao, idioma: p.idioma, titulo: p.oculto === 3 ? null : p.titulo, autor: p.oculto === 3 ? null : autor(p.conta, nomes),
  criadoEm: p.criado_em, ultimoEm: p.ultimo_em, respostas: p.respostas, ultimaDe: p.ultima_conta ? autor(p.ultima_conta, nomes) : null,
  fixado: !!p.fixado, fechado: !!p.fechado, situacao: situacao(p),
});
const euDe = (eu) => ({ eu: eu || '', criador: eu && ehCriador(eu) ? 1 : 0 });

export function listar({ secao, pagina, eu }) {
  const nomes = mapaDeApelidos();
  const s = SECOES.includes(secao) ? secao : null;
  const pg = Math.min(10_000, Math.max(1, Math.floor(Number(pagina)) || 1));
  const total = qQuantos.get({ ...euDe(eu), secao: s }).n;
  return {
    secoes: Object.fromEntries(SECOES.map((x) => [x, 0]).concat(qPorSecao.all().map((r) => [r.secao, r.n]))),
    secao: s, pagina: pg, paginas: Math.max(1, Math.ceil(total / cfg.porPagina)), total,
    topicos: qLista.all({ ...euDe(eu), secao: s, limite: cfg.porPagina, pular: (pg - 1) * cfg.porPagina }).map((p) => assunto(p, nomes)),
    eu: eu ? autor(eu, nomes) : null,
  };
}

export function topico(id, eu) {
  const p = qTopico.get({ ...euDe(eu), id });
  if (!p) throw new Recusa('assunto não encontrado', 404);
  const nomes = mapaDeApelidos();
  return { ...assunto(p, nomes), texto: p.oculto === 3 ? null : p.texto, lista: qRespostas.all({ ...euDe(eu), id }).map((r) => post(r, nomes)), eu: eu ? autor(eu, nomes) : null };
}

/** As últimas conversas, para o quadro da página inicial e da Minerar. */
export function ultimas(limite = 4) {
  const nomes = mapaDeApelidos();
  return { lista: qUltimas.all(Math.min(10, Math.max(1, Math.floor(limite) || 4))).map((p) => assunto(p, nomes)) };
}

// --------------------------------------------------------------------- escrita
const inserir = db.prepare('INSERT INTO comunidade_posts (topico, secao, idioma, titulo, texto, conta, criado_em, oculto) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
const qUltimoDe = db.prepare('SELECT MAX(criado_em) em FROM comunidade_posts WHERE conta = ?');
const qHoje = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(topico IS NULL), 0) t FROM comunidade_posts WHERE conta = ? AND criado_em > ?');
const qEsperando = db.prepare('SELECT COUNT(*) n FROM comunidade_posts WHERE conta = ? AND oculto = 2');
const qIgual = db.prepare('SELECT 1 FROM comunidade_posts WHERE conta = ? AND texto = ? AND criado_em > ?');

const porIp = new Map(); // ip -> horas das postagens nas últimas 24 h
setInterval(() => { for (const [ip, l] of porIp) if (l.at(-1) < agora() - 86400) porIp.delete(ip); }, 3600_000).unref();

const ERROS = {
  caractere: 'o texto tem um caractere que não pode ser usado',
  'titulo-curto': 'o título está curto demais',
  'titulo-longo': 'o título está longo demais',
  'texto-curto': 'escreva alguma coisa',
  'texto-longo': 'o texto está longo demais',
};
const limpo = (r) => { if (r.erro) throw new Recusa(ERROS[r.erro] || r.erro); return r.texto; };
const logado = (eu) => {
  if (!eu) throw new Recusa('entre com a sua carteira para escrever', 401);
  if (qLigacao.get(eu)?.bloqueada) throw new Recusa('esta carteira foi bloqueada na Comunidade', 403);
  return eu;
};

/** Grava um assunto (topicoId null) ou uma resposta, com os limites e a revisão. */
function gravar({ eu, ip, topicoId, secao = null, idioma = null, titulo = null, texto }) {
  const criador = ehCriador(eu), ag = agora();
  if (!criador) {
    const espera = (qUltimoDe.get(eu).em || 0) + cfg.intervaloS - ag;
    if (espera > 0) throw new Recusa(`espere ${espera} segundos para escrever de novo`, 429);
    const hoje = qHoje.get(eu, ag - 86400);
    if (hoje.n >= cfg.postsDia || (topicoId === null && hoje.t >= cfg.topicosDia)) throw new Recusa('você chegou ao limite de postagens de hoje', 429);
    const doIp = (porIp.get(ip) || []).filter((x) => x > ag - 86400);
    if (doIp.length >= cfg.ipDia) throw new Recusa('você chegou ao limite de postagens de hoje', 429);
    if (qIgual.get(eu, texto, ag - 86400)) throw new Recusa('você já escreveu isso hoje', 409);
    porIp.set(ip, [...doIp, ag]);
  }
  const motivo = criador ? null : precisaRevisaoComunidade(`${titulo || ''}\n${texto}`);
  if (motivo && qEsperando.get(eu).n >= cfg.revisaoMax) throw new Recusa('você já tem textos esperando aprovação; aguarde', 429);
  const id = Number(inserir.run(topicoId, secao, idioma, titulo, texto, eu, ag, motivo ? 2 : 0).lastInsertRowid);
  console.log(`comunidade: ${topicoId === null ? 'assunto' : 'resposta'} ${id} de ${eu}${motivo ? ` (esperando aprovação: ${motivo})` : ''}`);
  if (!criador) avisar(qPost.get(id), motivo);
  return { id, topico: topicoId ?? id, emRevisao: Boolean(motivo) };
}

export function abrirTopico(corpo, eu, ip) {
  logado(eu);
  if (!SECOES.includes(corpo.secao)) throw new Recusa('seção inválida');
  if (corpo.secao === 'avisos' && !ehCriador(eu)) throw new Recusa('só o criador escreve nos Avisos', 403);
  return gravar({ eu, ip, topicoId: null, secao: corpo.secao, idioma: corpo.idioma === 'en' ? 'en' : 'pt', titulo: limpo(limparTitulo(corpo.titulo)), texto: limpo(limparCorpo(corpo.texto)) });
}

export function responderTopico(corpo, eu, ip) {
  logado(eu);
  const p = qPost.get(Number(corpo.topico) || 0);
  if (!p || p.topico !== null || p.oculto !== 0) throw new Recusa('assunto não encontrado', 404);
  if (p.fechado && !ehCriador(eu)) throw new Recusa('este assunto está fechado', 403);
  return gravar({ eu, ip, topicoId: p.id, texto: limpo(limparCorpo(corpo.texto)) });
}

const apagar = db.prepare("UPDATE comunidade_posts SET oculto = 3, texto = '', titulo = NULL, fixado = 0 WHERE id = ?");
/** Quem escreveu apaga o próprio texto (some do banco também). */
export function apagarPost({ id }, eu) {
  if (!eu) throw new Recusa('entre com a sua carteira para escrever', 401);
  const p = qPost.get(Number(id) || 0);
  if (!p || p.oculto === 3 || p.conta !== eu) throw new Recusa('texto não encontrado', 404);
  apagar.run(p.id);
  return { ok: true, topico: p.topico ?? p.id };
}

// ------------------------------------------------------------------- moderação
const mudarOculto = db.prepare('UPDATE comunidade_posts SET oculto = ? WHERE id = ? AND oculto <> 3');
const esconderTudo = db.prepare('UPDATE comunidade_posts SET oculto = 1 WHERE conta = ? AND oculto IN (0, 2)');
const mudarFixado = db.prepare('UPDATE comunidade_posts SET fixado = ? WHERE id = ? AND topico IS NULL');
const mudarFechado = db.prepare('UPDATE comunidade_posts SET fechado = ? WHERE id = ? AND topico IS NULL');

function agir(p, acao) {
  if (acao === 'aprovar') mudarOculto.run(0, p.id);
  else if (acao === 'esconder') mudarOculto.run(1, p.id);
  else if (acao === 'bloquear') {
    if (ehCriador(p.conta)) throw new Recusa('não dá para bloquear o criador');
    db.transaction(() => { esconderTudo.run(p.conta); bloquear.run(p.conta, 1); fimSessoesDe.run(p.conta); })();
  } else if (acao === 'desbloquear') bloquear.run(p.conta, 0);
  else if (acao === 'fixar') mudarFixado.run(p.fixado ? 0 : 1, p.id);
  else if (acao === 'fechar') mudarFechado.run(p.fechado ? 0 : 1, p.id);
  else throw new Recusa('ação desconhecida');
  console.log(`comunidade: ${acao} no texto ${p.id} (${p.conta})`);
  return qPost.get(p.id);
}

/** Pelo site, com a carteira do criador. */
export function moderarPeloSite({ id, acao }, eu) {
  if (!eu || !ehCriador(eu)) throw new Recusa('só o criador pode fazer isso', 403);
  const p = qPost.get(Number(id) || 0);
  if (!p) throw new Recusa('texto não encontrado', 404);
  const d = agir(p, String(acao));
  return { ok: true, situacao: situacao(d) };
}

/** Pelos botões do aviso no celular: o link vale só para aquele texto e aquela ação. */
export const tokenComunidade = (id, acao) => createHmac('sha256', config.segredo).update(`comunidade:${id}:${acao}`).digest('hex').slice(0, 32);
const ACOES_LINK = ['aprovar', 'esconder', 'bloquear', 'desbloquear'];
export function moderarPeloLink(id, acao, token) {
  if (!ACOES_LINK.includes(acao)) throw new Recusa('ação desconhecida');
  const certo = Buffer.from(tokenComunidade(Number(id), acao)), veio = Buffer.from(String(token || ''));
  if (veio.length !== certo.length || !timingSafeEqual(veio, certo)) throw new Recusa('link inválido', 403);
  const p = qPost.get(Number(id));
  if (!p) throw new Recusa('texto não encontrado', 404);
  return agir(p, acao);
}

const SITE = (env.SITE_URL || 'https://graocripto.com.br').replace(/\/$/, '');
export const linkModerar = (id, acao) => `${SITE}/api/moderar?tipo=comunidade&id=${id}&acao=${acao}&t=${tokenComunidade(id, acao)}`;

const MOTIVOS = { link: 'tem link', email: 'tem e-mail', carteira: 'tem endereço de carteira', numero: 'tem número longo', golpe: 'tem palavra comum em golpe' };
let avisosNaHora = { h: 0, n: 0 };
function avisar(p, motivo) {
  const url = env.NTFY;
  if (!url) return;
  const h = Math.floor(Date.now() / 3600_000);
  if (avisosNaHora.h !== h) avisosNaHora = { h, n: 0 };
  if (++avisosNaHora.n > cfg.avisosHora) return; // enxurrada: o resto fica para ver no site
  const pai = p.topico ? qPost.get(p.topico) : p;
  const texto = p.texto.length > 600 ? p.texto.slice(0, 600) + '…' : p.texto;
  const corpo = `${p.topico ? `Resposta em "${pai.titulo || '[apagado]'}"` : `Assunto: "${p.titulo}"`}\n\n${texto}\n\n${p.conta.slice(0, 6)}…${p.conta.slice(-4)}`
    + (motivo ? `\n\nESPERANDO APROVAÇÃO: ${MOTIVOS[motivo] || motivo}. Só aparece no site depois de aprovado.` : '\n\nJá está no site.');
  const botao = (nome, acao) => `http, ${nome}, ${linkModerar(p.id, acao)}, method=POST, clear=true`;
  const acoes = [...(motivo ? [botao('Aprovar', 'aprovar')] : []), botao('Esconder', 'esconder'), botao('Bloquear', 'bloquear')].join('; ');
  fetch(url, {
    method: 'POST', body: corpo,
    headers: { Title: motivo ? 'Grao: comunidade esperando aprovacao' : 'Grao: comunidade', Priority: motivo ? 'high' : 'default', Tags: 'busts_in_silhouette', Actions: acoes, Click: `${SITE}/comunidade?assunto=${pai.id}` },
    signal: AbortSignal.timeout(20_000),
  }).catch((e) => console.error('ntfy da comunidade falhou:', e.message));
}
