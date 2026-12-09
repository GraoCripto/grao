// Recebe e confere as shares, e fecha cada minuto com trabalho como um bloco.
import { sha256 } from '@noble/hashes/sha256';
import { config } from './config.js';
import { db, lerEstado, gravarEstado, ganhoDe, idDe } from './db.js';
import { recompensaDoBloco } from '../../comum/curva.js';
import { hashDoBloco, HASH_ZERO } from '../../comum/hashbloco.js';
import { tPeloHistorico, pesoDaShare, compromissoDasShares, JANELA_HISTORICO } from '../../comum/trabalho.js';

const enc = new TextEncoder();
const cacheDesafio = new Map();

export function agoraS() {
  return Date.now() / 1000;
}

/** Minuto atual contado desde o lançamento (o minuto 0 começa em INICIO). */
export function minutoAtual(t = agoraS()) {
  return Math.floor((t - config.inicio) / 60);
}

/** Desafio de um minuto: só é revelado quando o minuto começa. */
export function desafioDoMinuto(m) {
  let d = cacheDesafio.get(m);
  if (!d) {
    d = sha256(enc.encode(`${config.segredo}|GRAO|${m}`));
    cacheDesafio.set(m, d);
    if (cacheDesafio.size > 10) cacheDesafio.delete(cacheDesafio.keys().next().value);
  }
  return d;
}

export const hex = (b) => '0x' + Buffer.from(b).toString('hex');

function zeros(h) {
  let n = 0;
  for (const b of h) {
    if (b === 0) { n += 8; continue; }
    return n + Math.clz32(b) - 24;
  }
  return n;
}

const LIMITE_NONCE = 2n ** 64n;

/** Confere uma share de forma independente do minerador (outra implementação de SHA-256). */
export function conferirShare(desafio, contaBytes, nonce, t) {
  const buf = new Uint8Array(60);
  buf.set(desafio, 0);
  buf.set(contaBytes, 32);
  new DataView(buf.buffer).setBigUint64(52, nonce, true);
  return zeros(sha256(buf)) >= t;
}

// trabalho dos minutos ainda abertos: minuto -> Map(conta -> { peso, vistos:Set, t })
const abertos = new Map();

// Valor das shares (auditoria C1). Fase 1: o `t` declarado pelo minerador ficava travado no primeiro
// lote, com teto pelo histórico (sobrava uma vantagem de até ~1,2x para quem escolhesse o `t` do
// primeiro lote depois de ver os hashes). Fase 4, correção definitiva: o `t` é do SERVIDOR, tirado
// só do histórico público do endereço (comum/trabalho.js) e conhecido antes do primeiro hash
// (GET /api/estado?conta=…). O `t` que o minerador declara é ignorado: as shares são conferidas e
// pagas pelo `t` do servidor. Minerador antigo que declarar outro `t` recebe `tTravado` na resposta e
// passa a usar o do servidor (o cliente faz isso desde a fase 1).
const historicoPeso = db.prepare(`SELECT t.peso FROM trab t JOIN ids i ON i.id = t.cid JOIN blocos b ON b.numero = t.bloco
  WHERE i.conta = ? AND b.minuto BETWEEN ? AND ? ORDER BY t.bloco DESC LIMIT ${JANELA_HISTORICO.blocos}`);
const cacheT = new Map(); // `${minuto}|${conta}` -> t
// Teto de shares por endereço por minuto. Só uma máquina muito rápida no 1º ou 2º minuto de um endereço
// novo (antes de o histórico subir o `t`) chega nele: as shares guardadas (memória e tabela shares)
// ficam limitadas. Com o `t` ajustado são ~15 por minuto.
export const MAX_SHARES_MINUTO = 5000;

/** `t` do endereço no minuto (o mesmo em qualquer momento do minuto: a janela termina em m−2). */
export function tDaConta(conta, minuto) {
  const chave = `${minuto}|${conta}`;
  let t = cacheT.get(chave);
  if (t === undefined) {
    const pesos = historicoPeso.all(conta, minuto - JANELA_HISTORICO.de, minuto - JANELA_HISTORICO.ate).map((r) => r.peso);
    t = tPeloHistorico(config.dificMin, pesos);
    cacheT.set(chave, t);
    if (cacheT.size > 50_000) for (const k of cacheT.keys()) { if (Number(k.split('|')[0]) < minuto - 2) cacheT.delete(k); else break; }
  }
  return t;
}

export function trabalhoAberto(m) {
  return abertos.get(m);
}

/**
 * Recebe um lote de shares. Devolve { aceitos, recusados, motivo? }.
 * Cada share vale 2^(t − dificMin) unidades de trabalho, com o `t` dado pelo servidor.
 */
export function receberShares({ conta, minuto, t: tDeclarado, nonces }) {
  if (typeof conta !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(conta)) return { erro: 'conta inválida' };
  conta = conta.toLowerCase();
  if (tDeclarado !== undefined && !Number.isInteger(tDeclarado)) return { erro: 'dificuldade inválida' };
  if (!Array.isArray(nonces) || nonces.length === 0 || nonces.length > 64) return { erro: 'mande de 1 a 64 nonces' };
  const agora = agoraS();
  const atual = minutoAtual(agora);
  const noMinuto = (agora - config.inicio) % 60;
  if (!Number.isInteger(minuto) || !(minuto === atual || (minuto === atual - 1 && noMinuto < config.graca))) {
    return { erro: 'minuto encerrado', minutoAtual: atual };
  }
  if (atual < 0) return { erro: 'a mineração ainda não começou' };

  const desafio = desafioDoMinuto(minuto);
  const contaBytes = Buffer.from(conta.slice(2), 'hex');
  let doMinuto = abertos.get(minuto);
  if (!doMinuto) { doMinuto = new Map(); abertos.set(minuto, doMinuto); }
  let reg = doMinuto.get(conta);
  const t = reg ? reg.t : tDaConta(conta, minuto);
  const peso = pesoDaShare(t, config.dificMin);
  let aceitos = 0, recusados = 0;
  for (const s of nonces) {
    let n;
    try { n = BigInt(s); } catch { recusados++; continue; }
    if (n < 0n || n >= LIMITE_NONCE) { recusados++; continue; }
    if (reg && reg.vistos.has(n)) { recusados++; continue; }
    if (reg && reg.vistos.size >= MAX_SHARES_MINUTO) { recusados++; continue; }
    if (!conferirShare(desafio, contaBytes, n, t)) { recusados++; continue; }
    if (!reg) { reg = { peso: 0, vistos: new Set(), t }; doMinuto.set(conta, reg); }
    reg.vistos.add(n);
    reg.peso += peso;
    aceitos++;
  }
  return { aceitos, recusados, pesoNoMinuto: reg ? reg.peso : 0, minuto, mineradores: doMinuto.size, tTravado: t, t };
}

const inserirBloco = db.prepare('INSERT INTO blocos (numero, minuto, recompensa, peso_total, mineradores, fechado_em, hash, desafio, compromisso) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
const inserirShares = db.prepare('INSERT INTO shares (bloco, cid, t, nonces) VALUES (?, ?, ?, ?)');
/** nonces em ordem crescente, 8 bytes big-endian cada (o formato da tabela shares). */
export function noncesEmBytes(nonces) {
  const ns = [...nonces].map(BigInt).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const b = Buffer.alloc(ns.length * 8);
  ns.forEach((n, i) => b.writeBigUInt64BE(n, i * 8));
  return b;
}
const hashDoNumero = db.prepare('SELECT hash FROM blocos WHERE numero = ?');
const inserirTrabalho = db.prepare('INSERT INTO trab (bloco, cid, peso) VALUES (?, ?, ?)');
const lerConta = db.prepare('SELECT total, blocos FROM contas WHERE conta = ?');
const gravarConta = db.prepare(`INSERT INTO contas (conta, total, blocos, primeiro_bloco, ultimo_bloco) VALUES (@conta, @total, 1, @bloco, @bloco)
  ON CONFLICT(conta) DO UPDATE SET total = @total, blocos = blocos + 1, ultimo_bloco = @bloco`);

const fecharBloco = db.transaction((minuto, trabalho) => {
  const numero = Number(lerEstado('ultimo_bloco', '0')) + 1;
  const recompensa = recompensaDoBloco(numero);
  let pesoTotal = 0;
  for (const r of trabalho.values()) pesoTotal += r.peso;
  const pt = BigInt(pesoTotal);
  const linhas = [];
  for (const [conta, r] of trabalho) {
    const ganho = (recompensa * BigInt(r.peso)) / pt; // arredonda para baixo: o resto fica sem emitir
    linhas.push({ conta, peso: r.peso, ganho });
    inserirTrabalho.run(numero, idDe(conta), r.peso); // o ganho não é guardado: ver ganhoDe() em db.js
    inserirShares.run(numero, idDe(conta), r.t, noncesEmBytes(r.vistos));
    const c = lerConta.get(conta);
    gravarConta.run({ conta, total: ((c ? BigInt(c.total) : 0n) + ganho).toString(), bloco: numero });
  }
  const anterior = numero === 1 ? HASH_ZERO : hashDoNumero.get(numero - 1)?.hash;
  if (!anterior) throw new Error(`bloco ${numero - 1} sem hash: rode preencherHashes() antes`);
  const desafio = hex(desafioDoMinuto(minuto));
  const compromisso = compromissoDasShares([...trabalho].map(([conta, r]) => ({ conta, t: r.t, nonces: [...r.vistos] })));
  const hash = hashDoBloco({ numero, minuto, desafio, recompensa, anterior, trabalho: linhas, compromisso });
  inserirBloco.run(numero, minuto, recompensa.toString(), pesoTotal, trabalho.size, Math.floor(Date.now() / 1000), hash, desafio, compromisso);
  gravarEstado('ultimo_bloco', numero);
  gravarEstado('ultimo_minuto', minuto);
  return numero;
});

/** Fecha os minutos que já acabaram (passado o tempo de graça). Minuto vazio não vira bloco. */
export function fecharMinutos() {
  const agora = agoraS();
  const fechados = [];
  for (const m of [...abertos.keys()].sort((a, b) => a - b)) {
    const fimComGraca = config.inicio + (m + 1) * 60 + config.graca;
    if (agora < fimComGraca) continue;
    const trabalho = abertos.get(m);
    abertos.delete(m);
    if (trabalho.size === 0) continue;
    if (m <= Number(lerEstado('ultimo_minuto', '-1'))) continue; // nunca dois blocos no mesmo minuto
    fechados.push(fecharBloco(m, trabalho));
  }
  return fechados;
}

/** Calcula o hash dos blocos que ainda não têm (bancos de antes do hash encadeado), em ordem. */
export const preencherHashes = db.transaction(() => {
  const sem = db.prepare('SELECT numero, minuto, recompensa, peso_total FROM blocos WHERE hash IS NULL ORDER BY numero').all();
  const trabalhoDo = db.prepare('SELECT conta, peso FROM trabalho WHERE bloco = ?');
  const gravar = db.prepare('UPDATE blocos SET hash = ? WHERE numero = ?');
  for (const b of sem) {
    const anterior = b.numero === 1 ? HASH_ZERO : hashDoNumero.get(b.numero - 1)?.hash;
    if (!anterior) throw new Error(`bloco ${b.numero - 1} sem hash`);
    const hash = hashDoBloco({ numero: b.numero, minuto: b.minuto, desafio: hex(desafioDoMinuto(b.minuto)), recompensa: b.recompensa, anterior, trabalho: trabalhoDo.all(b.numero).map((t) => ({ ...t, ganho: ganhoDe(b.recompensa, t.peso, b.peso_total) })) });
    gravar.run(hash, b.numero);
  }
  // blocos antigos sem o desafio gravado
  db.prepare('SELECT numero, minuto FROM blocos WHERE desafio IS NULL').all()
    .forEach((b) => db.prepare('UPDATE blocos SET desafio = ? WHERE numero = ?').run(hex(desafioDoMinuto(b.minuto)), b.numero));
  return sem.length;
});
