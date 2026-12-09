// Desafio de cada minuto.
//
// Até o minuto DESAFIO_BASE_DESDE: sha256(SEGREDO | GRAO | minuto) — só o servidor sabia o segredo,
// então o servidor podia saber os desafios do futuro (crítica no Bitcointalk, 08/12/2026).
//
// A partir de DESAFIO_BASE_DESDE, o desafio mistura um bloco da Base que ninguém conhece antes:
//   bloco = o último bloco da Base com timestamp <= início do minuto − RECUO_S
//   desafio = sha256(SEGREDO_DESAFIO | GRAO | minuto | hash do bloco)
// Assim nem o servidor sabe o desafio antes de esse bloco existir (RECUO_S segundos antes do
// minuto). O resumo sha256(SEGREDO_DESAFIO) é publicado antes (em /api/estado), e o segredo é
// revelado quando for trocado: aí qualquer um refaz todos os desafios e confere com o explorador.
// O segredo continua na conta só para nenhum minerador calcular o desafio antes do servidor
// entregar.
//
// Se a rede não responder a tempo, o minuto usa o desafio antigo (só o segredo) e fica marcado
// como "reserva" na lista pública (/api/desafios), para todo mundo ver.
import { sha256 } from '@noble/hashes/sha256';
import { createPublicClient, http } from 'viem';
import { config } from './config.js';
import { db } from './db.js';

const enc = new TextEncoder();
const env = process.env;
export const regra = {
  desde: env.DESAFIO_BASE_DESDE ? Number(env.DESAFIO_BASE_DESDE) : null,
  recuoS: Number(env.DESAFIO_RECUO_S || 12),
  segredo: env.SEGREDO_DESAFIO || '',
};
if (regra.desde !== null && (!regra.segredo || !config.rpc)) throw new Error('DESAFIO_BASE_DESDE precisa de SEGREDO_DESAFIO e RPC_URL');
const toHex = (u8) => '0x' + Buffer.from(u8).toString('hex');
export const compromisso = regra.segredo ? toHex(sha256(enc.encode(regra.segredo))) : null;

db.exec(`CREATE TABLE IF NOT EXISTS desafios (
  minuto INTEGER PRIMARY KEY,
  origem TEXT NOT NULL,      -- 'base' | 'reserva'
  bloco_base INTEGER,        -- número do bloco da Base usado
  hash_base TEXT,
  ts_base INTEGER,
  desafio TEXT NOT NULL
)`);
const lerDesafio = db.prepare('SELECT * FROM desafios WHERE minuto = ?');
const gravarDesafio = db.prepare('INSERT OR IGNORE INTO desafios (minuto, origem, bloco_base, hash_base, ts_base, desafio) VALUES (?, ?, ?, ?, ?, ?)');
const faixa = db.prepare('SELECT * FROM desafios WHERE minuto BETWEEN ? AND ? ORDER BY minuto');

const leitor = config.rpc ? createPublicClient({ transport: http(config.rpc) }) : null;
const cache = new Map();
const guardar = (m, d) => { cache.set(m, d); if (cache.size > 20) cache.delete(cache.keys().next().value); return d; };

export const usaBase = (m) => regra.desde !== null && m >= regra.desde;
export const inicioDoMinuto = (m) => config.inicio + m * 60;
export const alvoDoMinuto = (m) => inicioDoMinuto(m) - regra.recuoS;

export function desafioAntigo(m) {
  return sha256(enc.encode(`${config.segredo}|GRAO|${m}`));
}
export function desafioComBase(segredo, m, hashBase) {
  return sha256(enc.encode(`${segredo}|GRAO|${m}|${hashBase.toLowerCase()}`));
}

/** Desafio do minuto m (síncrono). Na regra nova, se o bloco ainda não foi lido, trava como reserva. */
export function desafioDoMinuto(m) {
  const c = cache.get(m);
  if (c) return c;
  if (!usaBase(m)) return guardar(m, desafioAntigo(m));
  const r = lerDesafio.get(m);
  if (r) return guardar(m, Buffer.from(r.desafio.slice(2), 'hex'));
  const d = desafioAntigo(m);
  gravarDesafio.run(m, 'reserva', null, null, null, toHex(d));
  console.error(`desafio do minuto ${m}: bloco da Base não lido a tempo, usando o de reserva`);
  return guardar(m, Buffer.from(lerDesafio.get(m).desafio.slice(2), 'hex'));
}

// último bloco com timestamp <= alvo (precisa já existir um bloco depois do alvo)
async function blocoDoAlvo(alvo) {
  const ultimo = await leitor.getBlock({ blockTag: 'latest' });
  if (Number(ultimo.timestamp) <= alvo) return null; // ainda não dá para saber qual é o último
  const antes = await leitor.getBlock({ blockNumber: ultimo.number > 20n ? ultimo.number - 20n : 0n });
  const ritmo = Math.max(0.2, (Number(ultimo.timestamp) - Number(antes.timestamp)) / Number(ultimo.number - antes.number || 1n));
  let n = ultimo.number - BigInt(Math.max(0, Math.floor((Number(ultimo.timestamp) - alvo) / ritmo)));
  if (n < 0n) n = 0n;
  let b = await leitor.getBlock({ blockNumber: n });
  for (let i = 0; i < 200 && Number(b.timestamp) > alvo && b.number > 0n; i++) b = await leitor.getBlock({ blockNumber: b.number - 1n });
  for (let i = 0; i < 200; i++) {
    if (b.number >= ultimo.number) return null;
    const prox = await leitor.getBlock({ blockNumber: b.number + 1n });
    if (Number(prox.timestamp) > alvo) return Number(b.timestamp) <= alvo ? b : null;
    b = prox;
  }
  return null;
}

let preparando = false;
/** Lê na Base o bloco do próximo minuto assim que ele existe (chamado a cada 2 s). */
export async function prepararDesafios(agora = Date.now() / 1000) {
  if (regra.desde === null || !leitor || preparando) return;
  preparando = true;
  try {
    const m0 = Math.floor((agora - config.inicio) / 60);
    for (const m of [m0, m0 + 1]) {
      if (!usaBase(m) || cache.has(m) || lerDesafio.get(m)) continue;
      if (agora < alvoDoMinuto(m) + 1) continue; // o bloco do alvo ainda pode não ter sucessor
      const b = await blocoDoAlvo(alvoDoMinuto(m));
      if (!b) continue;
      const d = desafioComBase(regra.segredo, m, b.hash);
      gravarDesafio.run(m, 'base', Number(b.number), b.hash.toLowerCase(), Number(b.timestamp), toHex(d));
    }
  } catch (e) {
    console.error('desafio: leitura da Base falhou:', e.shortMessage || e.message);
  } finally { preparando = false; }
}

/** Lista pública: para cada minuto, de onde veio o desafio. */
export function desafiosDe(de, ate) {
  return faixa.all(de, ate).map((r) => ({ minuto: r.minuto, origem: r.origem, blocoBase: r.bloco_base, hashBase: r.hash_base, tsBase: r.ts_base, desafio: r.desafio }));
}

export function descricaoRegra() {
  if (regra.desde === null) return { tipo: 'segredo', formula: 'sha256(segredo|GRAO|minuto)' };
  return {
    tipo: 'base',
    desdeMinuto: regra.desde,
    desdeUnix: inicioDoMinuto(regra.desde),
    recuoS: regra.recuoS,
    compromissoDoSegredo: compromisso,
    formula: 'sha256(segredo|GRAO|minuto|hash do último bloco da Base com timestamp <= início do minuto - recuoS)',
  };
}
