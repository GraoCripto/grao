// Servidor de conferência do Grão (GRAO): desafios, shares, blocos, saldos, provas de saque.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { verifyMessage, isAddress } from 'viem';
import { config } from './config.js';
import { atividade } from './agora.js';
import { db, lerEstado, ganhoDe } from './db.js';
import { minutoAtual, desafioDoMinuto, receberShares, fecharMinutos, recuperarAbertos, trabalhoAberto, hex, agoraS, preencherHashes, tDaConta } from './minerio.js';
import { publicarEpoca, cuidarDaPendente, conferirNaPartida, prova, ultimaEpoca, propostaEsperando, propostasEsperando, liberacoes, ativo, leitor, abi as abiGrao } from './publicacao.js';
import { mensagemVinculo, vinculoDe, gravarVinculo } from './diario.js';
import { motivo } from './eventos.js';
import { horaDeRegistrar } from './horario.js';
import { acompanharPagamentos, pagamentosDoPedido, lidosAte } from './pagamentos.js';
import { processarMensagens, reverRecusadas, mensagemDoBloco, resumoMensagens, moderar } from './mensagens.js';
import { resumoApelidos, moderarApelido } from './apelidos.js';
import { acompanharSaques, resumoSaques } from './saques.js';
import { acompanharLivro, resumoLivro } from './livro.js';
import { mercado } from './mercado.js';
import { completarPool, historicoPool } from './pool.js';
import * as comunidade from './comunidade.js';
import * as fazenda from './fazenda.js';
import * as capsula from './capsula.js';
import { prepararDesafios, desafiosDe, descricaoRegra } from './desafio.js';
import { MAX_SHARES_MINUTO } from './minerio.js';
import { taxasAtivo, situacaoTaxas, situacaoTx, sacarSemTaxa, enviarSemTaxa, prepararQueima, mandarQueima, saldoNaRede, situacaoSaqueAuto, mudarSaqueAuto, rodarSaquesAuto, limparAutorizacoes } from './patrocinio.js';
import { exportarFaltantes, lerRegistro } from './registros.js';
import { pesado } from './pesado.js';
import { recompensaDoBloco, emissaoAte } from '../../comum/curva.js';

// ------------------------------------------------------------------ consultas

const qBlocos = db.prepare('SELECT numero, minuto, recompensa, peso_total, mineradores, fechado_em, hash, desafio, compromisso FROM blocos WHERE numero < ? ORDER BY numero DESC LIMIT ?');
const qTrabalhoBloco = db.prepare('SELECT conta, peso FROM trabalho WHERE bloco = ? ORDER BY peso DESC');
const qBloco = db.prepare('SELECT numero, minuto, recompensa, peso_total, mineradores, fechado_em, hash, desafio, compromisso FROM blocos WHERE numero = ?');
const qHashDe = db.prepare('SELECT hash FROM blocos WHERE numero = ?');
const qMaiorDoBloco = db.prepare('SELECT conta, peso FROM trabalho WHERE bloco = ? ORDER BY peso DESC LIMIT 1');
const qEpocaDoBloco = db.prepare('SELECT numero, tx, criada_em, blocos, hash_bloco, valida_em, valeu FROM epocas WHERE blocos >= ? ORDER BY numero LIMIT 1');
const qEpocas = db.prepare('SELECT numero, blocos, distribuido, raiz, hash_bloco, tx, criada_em, valida_em, valeu FROM epocas WHERE numero < ? ORDER BY numero DESC LIMIT ?');

/** Bloco com os dados do explorador: desafio do minuto (já encerrado), maior minerador e registro no contrato. */
function blocoCompleto(b) {
  const maior = qMaiorDoBloco.get(b.numero);
  const ep = qEpocaDoBloco.get(b.numero);
  return {
    ...b,
    desafio: b.desafio || hex(desafioDoMinuto(b.minuto)),
    anterior: b.numero === 1 ? '0x' + '0'.repeat(64) : qHashDe.get(b.numero - 1)?.hash || null,
    hashes: b.peso_total * 2 ** config.dificMin,
    hora: config.inicio + (b.minuto + 1) * 60,
    maior: maior ? { conta: maior.conta, parte: maior.peso / b.peso_total } : null,
    mensagem: mensagemDoBloco(b.numero),
    epoca: ep ? { numero: ep.numero, tx: ep.tx, em: ep.criada_em, validaEm: ep.valida_em ?? ep.criada_em, valeu: ep.valeu !== 0, ancora: ep.hash_bloco ? { bloco: ep.blocos, hash: ep.hash_bloco } : null } : null,
  };
}
const qConta = db.prepare('SELECT * FROM contas WHERE conta = ?');
const qUltimosDaConta = db.prepare('SELECT t.bloco, t.peso, b.peso_total, b.mineradores, b.minuto, b.recompensa FROM trabalho t JOIN blocos b ON b.numero = t.bloco WHERE t.conta = ? ORDER BY t.bloco DESC LIMIT ?');
const qGanhosDesde = db.prepare('SELECT t.peso, b.minuto, b.recompensa, b.peso_total FROM trabalho t JOIN blocos b ON b.numero = t.bloco WHERE t.conta = ? AND b.minuto >= ?');
const qDestino = db.prepare('SELECT total FROM destinos WHERE destino = ?');

// O que percorre todas as contas ou o trabalho inteiro é calculado no fio separado (fio.js) e guardado
// aqui: cada pedido usa o resultado pronto, e muita conta pequena não para a mineração.

// histórico por dia (gráfico e marcos da Transparência) e dias diferentes em que cada conta minerou
// (medalhas do ranking): no máximo a cada 10 min; enquanto recalcula, vale o anterior
const MARCOS = [1, 1440, 10_080, 100_000, 525_600, 1_051_200];
let cacheHist = { em: 0, valor: null, dias: null }, histIndo = null;
function historico() {
  if (Date.now() - cacheHist.em >= 600_000 && !histIndo) {
    histIndo = pesado('leitura', 'historico', { dificMin: config.dificMin }).then((h) => {
      const ultimo = Number(lerEstado('ultimo_bloco', '0'));
      const marcos = MARCOS.map((n) => {
        const b = n <= ultimo ? qBloco.get(n) : null;
        return { bloco: n, atingido: !!b, em: b ? b.fechado_em : null };
      });
      cacheHist = { em: Date.now(), valor: { dias: h.dias, marcos, blocos: ultimo, calculadoEm: Math.floor(Date.now() / 1000) }, dias: new Map(h.porConta) };
      return cacheHist;
    }).finally(() => { histIndo = null; });
    histIndo.catch((e) => console.error('erro ao calcular o histórico:', e.message));
  }
  return cacheHist.valor ? cacheHist : histIndo;
}
// logo depois da partida, sem o histórico pronto: conta só os dias desta conta
const qDiasDaConta = db.prepare('SELECT COUNT(DISTINCT b.minuto / 1440) AS dias FROM trab t JOIN blocos b ON b.numero = t.bloco WHERE t.cid = (SELECT id FROM ids WHERE conta = ?)');
comunidade.ligarComunidade({ dias: (conta) => { historico(); return cacheHist.dias ? cacheHist.dias.get(conta) || 0 : qDiasDaConta.get(conta).dias; } });

// "quantos mineraram nas últimas 24 h": recalcula no máximo a cada 30 s
// (o primeiro, na partida, é calculado na hora)
const qMineradores24h = db.prepare('SELECT COUNT(DISTINCT cid) AS n FROM trab WHERE bloco > ?');
let cache24h = null, indo24h = null;
function mineradores24h(blocos) {
  cache24h ||= { em: Date.now(), n: qMineradores24h.get(Math.max(0, blocos - 1440)).n };
  if (Date.now() - cache24h.em > 30_000 && !indo24h) {
    indo24h = pesado('leitura', 'mineradores24h', { desde: Math.max(0, blocos - 1440) })
      .then((n) => { cache24h = { em: Date.now(), n }; })
      .catch((e) => console.error('erro ao contar os mineradores do dia:', e.message))
      .finally(() => { indo24h = null; });
  }
  return cache24h.n;
}

/** Trabalho do minuto anterior: ainda aberto (segundos de tolerância) ou já fechado em bloco. */
function minutoAnterior(m) {
  const aberto = trabalhoAberto(m - 1);
  if (aberto) return [...aberto].map(([conta, r]) => ({ conta, peso: r.peso }));
  const b = qBloco.get(Number(lerEstado('ultimo_bloco', '0')));
  return b && b.minuto === m - 1 ? qTrabalhoBloco.all(b.numero) : [];
}
const atividadeAgora = (m, agora) => atividade({ aberto: trabalhoAberto(m), anterior: minutoAnterior(m), decorrido: (agora - config.inicio) % 60, dificMin: config.dificMin });

function estado(contaPedida) {
  const agora = agoraS();
  const m = minutoAtual(agora);
  const blocos = Number(lerEstado('ultimo_bloco', '0'));
  const ativos = atividadeAgora(m, agora);
  return {
    inicio: config.inicio,
    agora: Math.floor(agora),
    minuto: m,
    // antes do lançamento: quanto falta para começar; depois: quanto falta para o minuto acabar
    segundosRestantes: agora < config.inicio ? Math.ceil(config.inicio - agora) : Math.ceil(60 - ((agora - config.inicio) % 60)),
    desafio: m >= 0 ? hex(desafioDoMinuto(m)) : null,
    dificMin: config.dificMin,
    // fase 4: a dificuldade deste endereço neste minuto é dada pelo servidor (comum/trabalho.js)
    t: m >= 0 && /^0x[0-9a-fA-F]{40}$/.test(contaPedida || '') ? tDaConta(contaPedida.toLowerCase(), m) : undefined,
    blocos,
    proximaRecompensa: recompensaDoBloco(blocos + 1).toString(),
    emitidoPelaCurva: emissaoAte(blocos).toString(),
    mineradoresAgora: ativos.mineradores, // neste minuto ou no anterior (agora.js)
    hashrateAgora: ativos.hashrate,
    mineradores24h: mineradores24h(blocos),
    contrato: config.contrato || null,
    criador: config.criador || null,
    chainId: config.chainId,
    desdeBloco: config.desdeBloco.toString(), // bloco da rede onde o contrato nasceu
    epoca: ultimaEpoca(), // registro em vigor (o que os saques usam)
    proposta: propostaEsperando(), // o registro proposto mais novo, esperando valer
    propostas: propostasEsperando(), // contrato versão 4: todos os que esperam valer (a fila), do mais antigo ao mais novo
    publicacaoAtiva: ativo,
    registroACadaMin: config.publicarACadaMin, // de quanto em quanto tempo o servidor propõe um registro
    dificQuedaDesde: config.quedaDesde, // minuto em que começa a queda rápida da dificuldade (a conferência usa)
    // regras do servidor, públicas (antes só estavam no código)
    regras: {
      dificMin: config.dificMin,
      toleranciaS: config.graca, // shares do minuto que acabou ainda valem por estes segundos
      pedidosPorMinutoPorIp: config.limitePorMinuto,
      noncesPorPedido: 64,
      sharesPorMinutoPorEndereco: MAX_SHARES_MINUTO,
      desafio: descricaoRegra(),
    },
  };
}

const qBlocosFaixa = db.prepare('SELECT numero, minuto, desafio, recompensa, hash, compromisso FROM blocos WHERE numero BETWEEN ? AND ? ORDER BY numero');
const qTrabFaixa = db.prepare('SELECT bloco, conta, peso FROM trabalho WHERE bloco BETWEEN ? AND ?');
const qSharesFaixa = db.prepare('SELECT s.bloco, i.conta, s.t, s.nonces FROM shares s JOIN ids i ON i.id = s.cid WHERE s.bloco BETWEEN ? AND ?');
const noncesDeBytes = (b) => { const r = []; for (let i = 0; i < b.length; i += 8) r.push(b.readBigUInt64BE(i).toString()); return r; };
// cada bloco: [numero, minuto, desafio, recompensa, hash, [[conta, peso]], compromisso|null, [[conta, t, [nonces]]]]
// (os dois últimos só nos blocos da fase 4 em diante)
function blocosParaConferir(de, ate) {
  const porBloco = new Map(), sharesPorBloco = new Map();
  for (const t of qTrabFaixa.all(de, ate)) {
    if (!porBloco.has(t.bloco)) porBloco.set(t.bloco, []);
    porBloco.get(t.bloco).push([t.conta, t.peso]);
  }
  for (const s of qSharesFaixa.all(de, ate)) {
    if (!sharesPorBloco.has(s.bloco)) sharesPorBloco.set(s.bloco, []);
    sharesPorBloco.get(s.bloco).push([s.conta, s.t, noncesDeBytes(s.nonces)]);
  }
  return qBlocosFaixa.all(de, ate).map((b) => [b.numero, b.minuto, b.desafio || hex(desafioDoMinuto(b.minuto)), b.recompensa, b.hash, porBloco.get(b.numero) || [],
    b.compromisso || null, b.compromisso ? sharesPorBloco.get(b.numero) || [] : null]);
}

/** Manda a faixa aos poucos, 10 blocos por vez: com muitos mineradores, mil blocos juntos não cabem na memória. */
async function mandarBlocos(res, de, ate) {
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=30', 'access-control-allow-origin': '*' });
  let antes = '[';
  for (let n = de; n <= ate && !res.destroyed; n += 10) {
    const parte = blocosParaConferir(n, Math.min(ate, n + 9));
    if (!parte.length) break;
    const cheio = !res.write(antes + JSON.stringify(parte).slice(1, -1));
    antes = ',';
    // espera quem está baixando
    if (cheio) await new Promise((ok) => { const fim = () => { res.off('drain', fim); res.off('close', fim); ok(); }; res.once('drain', fim); res.once('close', fim); });
    await new Promise(setImmediate); // e, de qualquer jeito, atende os outros pedidos antes de continuar
  }
  res.end(antes === '[' ? '[]' : ']');
}

// Números do explorador (fase 3, item 7). O que vem da rede é lido no máximo a cada 60 s.
const qSomaMinerado = db.prepare('SELECT total FROM contas');
let cacheSoma = { bloco: -1, soma: 0n };
/** Soma do que os blocos deram: só muda quando fecha um bloco. */
function somaMinerado(bloco) {
  if (cacheSoma.bloco !== bloco) {
    let soma = 0n;
    for (const c of qSomaMinerado.iterate()) soma += BigInt(c.total);
    cacheSoma = { bloco, soma };
  }
  return cacheSoma.soma;
}
const qQueimado = db.prepare('SELECT queimado, para_mineradores FROM pagamentos');
const qPesoDesde = db.prepare('SELECT COALESCE(SUM(peso_total), 0) p, COUNT(*) n FROM blocos WHERE minuto >= ?');
let cacheRede = { em: 0, valor: null };
async function lerRede() {
  if (!config.contrato || !config.rpc) return null;
  if (Date.now() - cacheRede.em < 60_000 && cacheRede.valor) return cacheRede.valor;
  const ler = (functionName, args) => leitor.readContract({ address: config.contrato, abi: abiGrao, functionName, args });
  const [distribuido, pago, emitido, reciclado, totalSupply, caixa, blocosRede] = await Promise.all([
    ler('distribuido'), ler('pago'), ler('emitido'), ler('reciclado'), ler('totalSupply'), ler('balanceOf', [config.contrato]), ler('blocos'),
  ]);
  cacheRede = { em: Date.now(), valor: { distribuido, pago, emitido, reciclado, totalSupply, caixa, blocos: blocosRede } };
  return cacheRede.valor;
}
async function numeros() {
  const blocos = Number(lerEstado('ultimo_bloco', '0'));
  const minerado = somaMinerado(blocos);
  let queimado = 0n, pagoAosMineradores = 0n;
  for (const p of qQueimado.all()) { queimado += BigInt(p.queimado); pagoAosMineradores += BigInt(p.para_mineradores); }
  const m = minutoAtual();
  const hora = qPesoDesde.get(m - 60);
  const rede = await lerRede().catch(() => null);
  const MEIA = 1_051_200;
  const proximaMeia = Math.ceil((blocos + 1) / MEIA) * MEIA;
  const r = {
    blocos,
    recompensaAtual: recompensaDoBloco(blocos + 1).toString(),
    proximas: [
      { bloco: blocos + 1440, recompensa: recompensaDoBloco(blocos + 1440).toString(), quando: 'daqui a 1.440 blocos (um dia minerando todo minuto)' },
      { bloco: proximaMeia, recompensa: recompensaDoBloco(proximaMeia).toString(), quando: 'no fim da meia-vida atual' },
    ],
    mineradoPelosBlocos: minerado.toString(), // soma do que cada bloco deu (sem o reciclado)
    curvaAteAqui: emissaoAte(blocos).toString(), // o máximo que a curva permite até este bloco
    mineradoresAgora: atividadeAgora(m, agoraS()).mineradores,
    mineradores24h: mineradores24h(blocos),
    hashrateUltimaHora: Math.round((hora.p * 2 ** config.dificMin) / 3600),
    blocosUltimaHora: hora.n,
    queimadoEmPagamentos: queimado.toString(),
    pagamentosParaMineradores: pagoAosMineradores.toString(),
    recicladoDistribuido: lerEstado('reciclado_distribuido', '0'),
    rede: null,
  };
  if (rede) {
    // caixa = GRAO parado no contrato; o esperado é o reciclado que ainda não saiu em saques
    const doCaixaUsado = rede.pago - rede.emitido;
    const esperadoNoCaixa = rede.reciclado - doCaixaUsado;
    r.rede = {
      blocosRegistrados: rede.blocos.toString(),
      registradoSacavel: rede.distribuido.toString(),
      sacado: rede.pago.toString(),
      emitido: rede.emitido.toString(),
      emCirculacao: rede.totalSupply.toString(),
      reciclado: rede.reciclado.toString(),
      caixa: rede.caixa.toString(),
      recebidoPorTransferenciaDireta: (rede.caixa > esperadoNoCaixa ? rede.caixa - esperadoNoCaixa : 0n).toString(),
      aindaNaoSacado: (rede.distribuido - rede.pago).toString(),
    };
  }
  return r;
}

// o ranking só muda quando fecha um bloco ou sai um registro: calcula uma vez e serve a todos
let cacheRanking = { chave: '', promessa: null };
async function ranking(limite = 50) {
  const chave = `${lerEstado('ultimo_bloco', '0')}|${lerEstado('reciclado_distribuido', '0')}`;
  if (cacheRanking.chave !== chave) {
    const novo = { chave, promessa: pesado('leitura', 'ranking', { limite: 5000 }) };
    cacheRanking = novo;
    novo.promessa.catch(() => { if (cacheRanking === novo) cacheRanking = { chave: '', promessa: null }; });
  }
  const [lista, hist] = await Promise.all([cacheRanking.promessa, historico()]);
  return lista.slice(0, limite).map((r) => ({ ...r, dias: hist.dias.get(r.conta) || 0 }));
}

// saldos a sacar: muda quando fecha um bloco, quando um registro passa a valer ou quando alguém saca
const qQuantosSaques = db.prepare('SELECT COUNT(*) AS n FROM saques');
let cacheASacar = { chave: '', promessa: null };
function aSacar() {
  const chave = `${lerEstado('ultimo_bloco', '0')}|${lerEstado('reciclado_distribuido', '0')}|${ultimaEpoca()?.numero || 0}|${qQuantosSaques.get().n}`;
  if (cacheASacar.chave !== chave) {
    const novo = { chave, promessa: pesado('leitura', 'aSacar', {}) };
    cacheASacar = novo;
    novo.promessa.catch(() => { if (cacheASacar === novo) cacheASacar = { chave: '', promessa: null }; });
  }
  return cacheASacar.promessa;
}

/** Ganhos da conta na última hora e nas últimas 24 horas (pelo minuto de cada bloco). */
function resumo(c) {
  const agora = minutoAtual();
  const linhas = qGanhosDesde.all(c, agora - 1440);
  const r = { hora: { blocos: 0, ganho: 0n, hashes: 0 }, dia: { blocos: 0, ganho: 0n, hashes: 0 } };
  for (const l of linhas) {
    const hashes = l.peso * 2 ** config.dificMin;
    for (const [chave, desde] of [['dia', agora - 1440], ['hora', agora - 60]]) {
      if (l.minuto < desde) continue;
      r[chave].blocos++;
      r[chave].ganho += BigInt(ganhoDe(l.recompensa, l.peso, l.peso_total));
      r[chave].hashes += hashes;
    }
  }
  for (const k of ['hora', 'dia']) r[k].ganho = r[k].ganho.toString();
  return r;
}

async function conta(c, limite = 30) {
  const r = qConta.get(c);
  const destino = r?.destino || c;
  const [p, libera] = await Promise.all([prova(destino), liberacoes(destino)]);
  const ep = ultimaEpoca();
  return {
    conta: c,
    minerado: r ? (BigInt(r.total) + BigInt(r.reciclado)).toString() : '0',
    destino,
    blocos: r?.blocos || 0,
    noDestinoPublicado: p?.total || '0', // no registro em vigor: o que já pode ser sacado (menos o já sacado)
    noDestinoAcumulado: qDestino.get(destino)?.total || '0', // tudo, inclusive o que ainda não foi registrado
    // em cada registro que ainda espera valer: o total deste endereço e quando passa a valer
    liberacoes: libera,
    sacavelAteBloco: ep ? ep.blocos : 0, // blocos até aqui já estão registrados no contrato
    dificMin: config.dificMin,
    resumo: resumo(c),
    ultimos: qUltimosDaConta.all(c, limite).map((l) => ({ ...l, ganho: ganhoDe(l.recompensa, l.peso, l.peso_total) })),
  };
}

// ------------------------------------------------------------------- HTTP

const contadores = new Map();
function limitar(ip) {
  const m = Math.floor(Date.now() / 60000);
  const r = contadores.get(ip);
  if (!r || r.m !== m) { contadores.set(ip, { m, n: 1 }); return false; }
  r.n++;
  return r.n > config.limitePorMinuto;
}
setInterval(() => {
  const m = Math.floor(Date.now() / 60000);
  for (const [ip, r] of contadores) if (r.m < m) contadores.delete(ip);
}, 60000).unref();

function responder(res, status, corpo, extra = {}) {
  const s = JSON.stringify(corpo, (_, v) => (typeof v === 'bigint' ? v.toString() : v));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*', ...extra });
  res.end(s);
}

function lerCorpo(req, max = 16 * 1024) {
  return new Promise((ok, falha) => {
    let tam = 0;
    let estourou = false;
    const partes = [];
    req.on('data', (p) => {
      if (estourou) return; // descarta o resto sem guardar
      tam += p.length;
      if (tam > max) {
        estourou = true;
        partes.length = 0;
        const e = new Error('corpo grande demais');
        e.status = 413;
        falha(e);
        return;
      }
      partes.push(p);
    });
    req.on('end', () => {
      if (estourou) return;
      try { ok(JSON.parse(Buffer.concat(partes).toString('utf8') || '{}')); } catch { falha(new Error('JSON inválido')); }
    });
    req.on('error', falha);
  });
}

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.zip': 'application/zip', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json' };

function servirArquivo(req, res, url) {
  if (!config.siteDir) return false;
  let p = decodeURIComponent(url.pathname);
  if (p.endsWith('/')) p += 'index.html';
  const raiz = path.resolve(config.siteDir);
  let arq = path.resolve(raiz, '.' + p);
  if (!arq.startsWith(raiz + path.sep)) return false;
  if (!fs.existsSync(arq) && fs.existsSync(arq + '.html')) arq += '.html';
  if (!fs.existsSync(arq) || !fs.statSync(arq).isFile()) return false;
  res.writeHead(200, { 'content-type': TIPOS[path.extname(arq)] || 'application/octet-stream' });
  fs.createReadStream(arq).pipe(res);
  return true;
}


const servidor = http.createServer(async (req, res) => {
  // endereço malformado ("//", por exemplo) faz new URL falhar: responde 400 em vez de derrubar o servidor
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { return responder(res, 400, { erro: 'endereço inválido' }); }
  const ip = (req.socket.remoteAddress === '127.0.0.1' && req.headers['x-real-ip']) || req.socket.remoteAddress;
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type' });
      return res.end();
    }
    if (!url.pathname.startsWith('/api/')) {
      if (servirArquivo(req, res, url)) return;
      return responder(res, 404, { erro: 'não encontrado' });
    }
    if (limitar(ip)) return responder(res, 429, { erro: 'muitos pedidos, espere um minuto' });

    const p = url.pathname;
    if (req.method === 'GET' && p === '/api/estado') return responder(res, 200, estado(url.searchParams.get('conta')));

    if (req.method === 'POST' && p === '/api/shares') {
      const r = receberShares(await lerCorpo(req));
      return responder(res, r.erro ? 400 : 200, r);
    }

    // vínculo identidade → carteira (auditoria M5): cada assinatura traz o número do vínculo, e só vale
    // o número seguinte ao último. Assim uma assinatura antiga não desfaz uma troca posterior. A
    // mensagem sem número (minerador/página antigos) só vale para o primeiro vínculo.
    if (req.method === 'POST' && p === '/api/vincular') {
      const { conta: c, destino, assinatura, ordem } = await lerCorpo(req);
      if (!isAddress(c || '', { strict: false }) || !isAddress(destino || '', { strict: false })) return responder(res, 400, { erro: 'endereço inválido' });
      const cl = c.toLowerCase(), dl = destino.toLowerCase();
      if (cl === dl) return responder(res, 400, { erro: 'o destino tem que ser outro endereço' });
      const ultimo = vinculoDe(cl);
      const proxima = (ultimo?.ordem || 0) + 1;
      if (ordem !== undefined && ordem !== proxima) return responder(res, 409, { erro: `número do vínculo errado: o próximo é ${proxima}`, proxima });
      if (ordem === undefined && ultimo) return responder(res, 409, { erro: 'esta identidade já está ligada; para trocar, assine o vínculo com número', proxima });
      const mensagem = mensagemVinculo(cl, dl, ordem);
      const ok = await verifyMessage({ address: cl, message: mensagem, signature: assinatura }).catch(() => false);
      if (!ok) return responder(res, 403, { erro: 'assinatura não confere' });
      gravarVinculo(cl, dl, proxima, mensagem, assinatura);
      return responder(res, 200, { conta: cl, destino: dl, ordem: proxima });
    }

    let m;
    if (req.method === 'GET' && (m = p.match(/^\/api\/vinculo\/(0x[0-9a-fA-F]{40})$/))) {
      const v = vinculoDe(m[1].toLowerCase());
      return responder(res, 200, { conta: m[1].toLowerCase(), destino: v?.destino || null, ordem: v?.ordem || 0, proxima: (v?.ordem || 0) + 1 });
    }

    // blocos em formato compacto para a ferramenta de conferência (comum/conferir.js):
    // [numero, minuto, desafio, recompensa, hash, [[conta, peso], ...]]
    if (req.method === 'GET' && p === '/api/conferir/blocos') {
      const de = Math.max(1, Number(url.searchParams.get('de')) || 1);
      const ate = Math.min(de + 999, Number(url.searchParams.get('ate')) || de + 999);
      return await mandarBlocos(res, de, ate);
    }

    if (req.method === 'GET' && p === '/api/desafios') {
      const atual = minutoAtual();
      const ate = Math.min(atual, Number(url.searchParams.get('ate')) || atual);
      const de = Math.max(ate - 1439, Number(url.searchParams.get('de')) || ate - 59);
      return responder(res, 200, { regra: descricaoRegra(), lista: desafiosDe(de, ate) });
    }
    if (req.method === 'GET' && p === '/api/numeros') return responder(res, 200, await numeros());
    // taxa grátis (patrocinio.js): saque e envio de GRAO para quem não tem ETH
    if (req.method === 'GET' && p === '/api/taxas') return responder(res, 200, await situacaoTaxas(url.searchParams.get('conta')));
    if (req.method === 'GET' && (m = p.match(/^\/api\/taxas\/tx\/(0x[0-9a-fA-F]{64})$/))) {
      const t = await situacaoTx(m[1]);
      return responder(res, t ? 200 : 404, t || { erro: 'transação não encontrada' });
    }
    if (req.method === 'GET' && (m = p.match(/^\/api\/saldo\/(0x[0-9a-fA-F]{40})$/))) {
      if (!ativo && !taxasAtivo) return responder(res, 503, { erro: 'sem acesso à rede' });
      return responder(res, 200, await saldoNaRede(m[1]));
    }
    if (req.method === 'GET' && (m = p.match(/^\/api\/saque-auto\/(0x[0-9a-fA-F]{40})$/))) return responder(res, 200, situacaoSaqueAuto(m[1]));
    if (req.method === 'POST' && p === '/api/saque-auto') {
      try { return responder(res, 200, await mudarSaqueAuto(await lerCorpo(req))); }
      catch (e) { return responder(res, e.status || 400, { erro: String(e.message || e).slice(0, 200) }); }
    }
    if (req.method === 'POST' && (p === '/api/sacar-sem-taxa' || p === '/api/enviar-sem-taxa' || ((fazenda.ligada || capsula.ligada) && (p === '/api/queima/preparar' || p === '/api/queima/mandar')))) {
      try {
        const corpo = await lerCorpo(req);
        const r = p === '/api/queima/preparar' ? await prepararQueima(corpo) : p === '/api/queima/mandar' ? await mandarQueima(corpo, ip) : p === '/api/sacar-sem-taxa' ? await sacarSemTaxa(corpo.conta, ip) : await enviarSemTaxa(corpo, ip);
        return responder(res, 200, r);
      } catch (e) {
        if (e.status) return responder(res, e.status, { erro: e.message });
        console.error('taxa grátis:', e.shortMessage || e.message);
        return responder(res, 502, { erro: 'a rede recusou: ' + (e.shortMessage || e.message).split('\n')[0] });
      }
    }

    if (req.method === 'GET' && p === '/api/pool') return responder(res, 200, await historicoPool(), { 'cache-control': 'public, max-age=30' });
    if (req.method === 'GET' && p === '/api/mercado') return responder(res, 200, await mercado(), { 'cache-control': 'public, max-age=30' });

    if (req.method === 'GET' && (m = p.match(/^\/api\/conta\/(0x[0-9a-fA-F]{40})$/))) {
      const limite = Math.min(200, Math.max(1, Number(url.searchParams.get('limite')) || 30));
      return responder(res, 200, await conta(m[1].toLowerCase(), limite));
    }

    if (req.method === 'GET' && (m = p.match(/^\/api\/prova\/(0x[0-9a-fA-F]{40})$/))) {
      const r = await prova(m[1].toLowerCase());
      return responder(res, r ? 200 : 404, r || { erro: 'nenhuma época publicada ainda' });
    }

    if (req.method === 'GET' && p === '/api/blocos') {
      const antes = Number(url.searchParams.get('antes')) || Number.MAX_SAFE_INTEGER;
      const limite = Math.min(100, Number(url.searchParams.get('limite')) || 30);
      return responder(res, 200, qBlocos.all(antes, limite).map((b) => ({ ...b, mensagem: mensagemDoBloco(b.numero) })));
    }

    if (req.method === 'GET' && p === '/api/explorador') {
      const total = Number(lerEstado('ultimo_bloco', '0'));
      const antes = Number(url.searchParams.get('antes')) || total + 1;
      const limite = Math.min(100, Math.max(1, Number(url.searchParams.get('limite')) || 50));
      return responder(res, 200, { total, criador: config.criador || null, chainId: config.chainId, blocos: qBlocos.all(antes, limite).map(blocoCompleto) });
    }

    if (req.method === 'GET' && p === '/api/epocas') {
      const antes = Number(url.searchParams.get('antes')) || Number.MAX_SAFE_INTEGER;
      return responder(res, 200, qEpocas.all(antes, Math.min(200, Math.max(1, Number(url.searchParams.get('limite')) || 50))));
    }

    if (req.method === 'GET' && (m = p.match(/^\/api\/bloco\/(\d+)$/))) {
      const b = qBloco.get(Number(m[1]));
      return responder(res, b ? 200 : 404, { bloco: Number(m[1]), info: b ? blocoCompleto(b) : null, trabalho: b ? qTrabalhoBloco.all(Number(m[1])).map((t) => ({ ...t, ganho: ganhoDe(b.recompensa, t.peso, b.peso_total), hashes: t.peso * 2 ** config.dificMin })) : [] });
    }

    // lista completa de um registro (a última ou pelo número): quem tem direito a quanto
    if (req.method === 'GET' && (m = p.match(/^\/api\/registros\/(ultimo|\d+)(\.json)?$/))) {
      const texto = lerRegistro(m[1]);
      if (!texto) return responder(res, 404, { erro: 'registro não encontrado' });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', 'content-disposition': `inline; filename="grao-registro-${m[1]}.json"` });
      return res.end(texto);
    }

    if (req.method === 'GET' && p === '/api/ranking') return responder(res, 200, await ranking(Math.min(5000, Math.max(1, Number(url.searchParams.get('limite')) || 50))));
    if (req.method === 'GET' && p === '/api/a-sacar') return responder(res, 200, await aSacar());
    if (req.method === 'GET' && p === '/api/mensagens') {
      const pag = url.searchParams.get('pagador');
      return responder(res, 200, resumoMensagens(Number(url.searchParams.get('limite')) || 50, pag && isAddress(pag) ? pag.toLowerCase() : null));
    }
    // Comunidade (comunidade.js): ler é aberto; escrever exige a sessão de uma carteira que minerou
    if (p === '/api/comunidade' || p.startsWith('/api/comunidade/')) {
      const sessao = req.headers.authorization;
      const eu = comunidade.quemEh(sessao);
      const rota = p.slice('/api/comunidade'.length);
      if (req.method === 'GET') {
        if (rota === '') return responder(res, 200, comunidade.listar({ secao: url.searchParams.get('secao'), pagina: url.searchParams.get('pagina'), eu }));
        if (rota === '/ultimas') return responder(res, 200, comunidade.ultimas(Number(url.searchParams.get('limite')) || 4));
        if ((m = rota.match(/^\/assunto\/(\d{1,9})$/))) return responder(res, 200, comunidade.topico(Number(m[1]), eu));
      }
      if (req.method === 'POST') {
        const corpo = await lerCorpo(req);
        if (rota === '/entrar') return responder(res, 200, await comunidade.entrar(corpo));
        if (rota === '/sair') return responder(res, 200, comunidade.sair(sessao));
        if (rota === '/assunto') return responder(res, 200, comunidade.abrirTopico(corpo, eu, ip));
        if (rota === '/responder') return responder(res, 200, comunidade.responderTopico(corpo, eu, ip));
        if (rota === '/apagar') return responder(res, 200, comunidade.apagarPost(corpo, eu));
        if (rota === '/moderar') return responder(res, 200, comunidade.moderarPeloSite(corpo, eu));
      }
      return responder(res, 404, { erro: 'rota desconhecida' });
    }
    // Fazenda (fazenda.js): olhar é aberto; jogar usa a mesma entrada da Comunidade
    if (fazenda.ligada && (p === '/api/fazenda' || p.startsWith('/api/fazenda/'))) {
      const rota = p.slice('/api/fazenda'.length);
      const eu = comunidade.quemEh(req.headers.authorization);
      if (req.method === 'GET') {
        if (rota === '') return responder(res, 200, fazenda.geral());
        if (rota === '/cafes') return responder(res, 200, fazenda.catalogo());
        if (rota === '/minha') return responder(res, 200, fazenda.minha(eu));
        if ((m = rota.match(/^\/ver\/(0x[0-9a-fA-F]{40})$/))) return responder(res, 200, fazenda.ver(m[1]));
      }
      if (req.method === 'POST') return responder(res, 200, fazenda.agir(rota.slice(1), await lerCorpo(req), eu));
      return responder(res, 404, { erro: 'rota desconhecida' });
    }
    // Cápsula do tempo (capsula.js): cartas fechadas no navegador, entregues só depois da data
    if (capsula.ligada && (p === '/api/capsula' || p.startsWith('/api/capsula/'))) {
      if (p === '/api/capsula') return responder(res, 200, req.method === 'POST' ? capsula.criar(await lerCorpo(req, 40 * 1024), ip, comunidade.quemEh(req.headers.authorization)) : capsula.resumo(ip, comunidade.quemEh(req.headers.authorization)));
      if (req.method === 'GET' && (m = p.match(/^\/api\/capsula\/([0-9a-f]{32})$/))) return responder(res, 200, capsula.ver(m[1]));
      return responder(res, 404, { erro: 'rota desconhecida' });
    }
    // moderação pelos botões do aviso no celular: POST faz; GET mostra uma página com o botão
    // (para o link aberto no navegador não agir sozinho). O token vale só para aquela mensagem e ação.
    if (p === '/api/moderar' && (req.method === 'GET' || req.method === 'POST')) {
      const q = Object.fromEntries(['tx', 'log', 'acao', 't'].map((k) => [k, url.searchParams.get(k) || '']));
      const nome = { aprovar: 'Aprovar', esconder: 'Esconder' }[q.acao] || '?';
      const html = (corpo) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' }); res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Moderar mensagem</title><body style="font:18px system-ui;max-width:32rem;margin:2rem auto;padding:0 1rem">${corpo}</body>`); };
      const esc = (x) => String(x).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
      if (url.searchParams.get('tipo') === 'comunidade') {
        const acao = { aprovar: 'Aprovar o texto', esconder: 'Esconder o texto', bloquear: 'Bloquear a carteira e esconder tudo dela', desbloquear: 'Desbloquear a carteira' }[q.acao] || '?';
        if (req.method === 'GET') return html(`<p>${esc(acao)}?</p><form method="post"><button style="font-size:1.1rem;padding:.6rem 1.2rem">${esc(acao)}</button></form>`);
        const c = comunidade.moderarPeloLink(url.searchParams.get('id'), q.acao, q.t);
        const feito = { aprovar: 'texto aprovado, já aparece no site', esconder: 'texto escondido do site', bloquear: 'carteira bloqueada e textos dela escondidos', desbloquear: 'carteira desbloqueada (os textos continuam escondidos)' }[q.acao];
        return html(`<p>Pronto: ${feito}.</p><blockquote>${esc(c.titulo || '')} ${esc(c.texto)}</blockquote>${q.acao === 'bloquear' ? `<p><a href="${esc(comunidade.linkModerar(c.id, 'desbloquear'))}">Foi engano? Desbloquear</a></p>` : ''}`);
      }
      if (req.method === 'GET') return html(`<p>${esc(nome)} ${url.searchParams.get('tipo') === 'nome' ? 'o apelido' : 'a mensagem'} desta transação?</p><form method="post"><button style="font-size:1.1rem;padding:.6rem 1.2rem">${esc(nome)}</button></form>`);
      if (url.searchParams.get('tipo') === 'nome') {
        const a = moderarApelido(q.tx, q.log, q.acao, q.t);
        console.log(`apelido ${JSON.stringify(a.nome)} ${q.acao === 'aprovar' ? 'aprovado' : 'escondido'} pelo moderador`);
        return html(`<p>Pronto: apelido ${q.acao === 'aprovar' ? 'aprovado, já aparece no site' : 'escondido do site'}.</p><blockquote>${esc(a.nome)}</blockquote>`);
      }
      const m = moderar(q.tx, q.log, q.acao, q.t);
      console.log(`mensagem do bloco ${m.bloco} ${q.acao === 'aprovar' ? 'aprovada' : 'escondida'} pelo moderador`);
      return html(`<p>Pronto: mensagem do bloco #${m.bloco} ${q.acao === 'aprovar' ? 'aprovada, já aparece no site' : 'escondida do site'}.</p><blockquote>${esc(m.texto)}</blockquote>`);
    }
    if (req.method === 'GET' && p === '/api/saques') {
      const c = url.searchParams.get('conta');
      return responder(res, 200, resumoSaques({ limite: Number(url.searchParams.get('limite')) || 200, conta: c && isAddress(c) ? c.toLowerCase() : null }));
    }
    if (req.method === 'GET' && p === '/api/livro') {
      const c = url.searchParams.get('conta');
      const a = Number(url.searchParams.get('antes'));
      return responder(res, 200, resumoLivro({
        limite: Number(url.searchParams.get('limite')) || 100,
        antes: Number.isSafeInteger(a) && a > 0 ? a : null,
        tipo: url.searchParams.get('tipo') || null,
        conta: c && isAddress(c) ? c.toLowerCase() : null,
      }));
    }
    if (req.method === 'GET' && p === '/api/apelidos') {
      const c = url.searchParams.get('conta');
      const n = url.searchParams.get('nome');
      return responder(res, 200, resumoApelidos({ nome: n != null ? n.slice(0, 200) : null, conta: c && isAddress(c) ? c.toLowerCase() : null }));
    }
    if (req.method === 'GET' && p === '/api/historico') return responder(res, 200, (await historico()).valor, { 'cache-control': 'public, max-age=300' });

    if (req.method === 'GET' && (m = p.match(/^\/api\/pagamento\/(0x[0-9a-fA-F]{64})$/))) {
      return responder(res, 200, pagamentosDoPedido(m[1]), { 'x-grao-lido-ate-bloco': String(lidosAte()) });
    }

    return responder(res, 404, { erro: 'rota desconhecida' });
  } catch (e) {
    return responder(res, e.status || 400, { erro: String(e.message || e).slice(0, 200) }, e.status === 413 ? { connection: 'close' } : {});
  }
});


// ------------------------------------------------------------ rotinas

const recuperadas = recuperarAbertos();
if (recuperadas) console.log(`trabalho dos minutos abertos recuperado: ${recuperadas} share(s)`);
setInterval(() => {
  try {
    const n = fecharMinutos();
    if (n.length) console.log(`bloco(s) fechado(s): ${n.join(', ')}`);
  } catch (e) { console.error('erro ao fechar minuto:', e); }
}, 2000);

async function rotinaPublicacao() {
  // uma publicação que ficou no meio (queda, RPC, recibo atrasado) é resolvida primeiro, a qualquer hora
  try { await cuidarDaPendente(); } catch (e) { console.error('erro ao conferir a publicação pendente:', e.shortMessage || e.message); }
  const ultima = Number(lerEstado('ultima_publicacao', '0'));
  if (!horaDeRegistrar(ultima, Date.now() / 1000, config.publicarACadaMin)) return;
  try { await publicarEpoca(); } catch (e) { console.error('erro ao publicar:', e.shortMessage || e.message); }
}
setInterval(rotinaPublicacao, 30_000);
// saque automático: depois que um registro novo passa a valer (patrocinio.js)
setInterval(() => rodarSaquesAuto().catch((e) => console.error('erro no saque automático:', e.shortMessage || e.message)), 30_000);
setInterval(() => limparAutorizacoes().catch((e) => console.error('taxa:', e.message)), 5 * 60_000);
setInterval(() => prepararDesafios().catch(() => {}), 2_000);
prepararDesafios().catch(() => {});

// pagamentos com GRAO: lê a blockchain em pedaços e guarda no banco (ver pagamentos.js)
async function rotinaPagamentos() {
  try {
    const n = await acompanharPagamentos();
    if (n) console.log(`${n} pagamento(s) novo(s) com GRAO`);
  } catch (e) { console.error('erro ao ler pagamentos:', motivo(e)); }
  try {
    const s = await acompanharSaques();
    if (s) console.log(`${s} saque(s) novo(s)`);
  } catch (e) { console.error('erro ao ler saques:', motivo(e)); }
  try {
    const l = await acompanharLivro();
    if (l) console.log(`${l} movimentação(ões) nova(s) no livro`);
  } catch (e) { console.error('erro ao ler o livro:', motivo(e)); }
  try { await completarPool(); } catch (e) { console.error('erro ao ler o histórico da pool:', motivo(e)); }
  try {
    for (const m of await processarMensagens()) console.log(`mensagem no bloco ${m.bloco}: ${JSON.stringify(m.texto)} (tx ${m.tx})`);
  } catch (e) { console.error('erro ao processar mensagens:', e.shortMessage || e.message); }
}
setInterval(rotinaPagamentos, 10_000);
rotinaPagamentos();
reverRecusadas()
  .then((lista) => { for (const m of lista) console.log(`recusada antes, agora aceita: mensagem no bloco ${m.bloco}: ${JSON.stringify(m.texto)} (tx ${m.tx})`); })
  .catch((e) => console.error('erro ao rever mensagens recusadas:', e.shortMessage || e.message));

exportarFaltantes()
  .then((n) => { if (n) console.log(`lista pública gravada para ${n} registro(s)`); })
  .catch((e) => console.error('erro ao gravar a lista pública dos registros:', e.message));

const preenchidos = preencherHashes();
if (preenchidos) console.log(`hash encadeado calculado para ${preenchidos} bloco(s) antigo(s)`);

conferirNaPartida().catch((e) => console.error('não deu para comparar o banco com a rede na partida:', e.shortMessage || e.message));

servidor.listen(config.porta, config.host, () => {
  console.log(`Grão ouvindo em http://${config.host}:${config.porta} | início ${new Date(config.inicio * 1000).toISOString()} | publicação ${ativo ? 'ATIVA a cada ' + config.publicarACadaMin + ' min' : 'desligada'}`);
});

// uma promessa esquecida não pode parar a mineração: registra e segue
process.on('unhandledRejection', (e) => console.error('erro não tratado:', e?.stack || e));

for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { servidor.close(); db.close(); process.exit(0); });
