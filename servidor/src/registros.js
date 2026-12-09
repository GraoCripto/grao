// Cada registro publicado no contrato vira um arquivo público com a lista completa de
// "quem tem direito a quanto". Com esse arquivo, qualquer pessoa reconstrói a árvore de
// Merkle, confere que a raiz é a mesma que está no contrato e saca sozinha, sem depender
// deste servidor (ver site-src/emergencia). O script scripts/backup-grao.sh copia a pasta
// para fora da VPS a cada hora.
import fs from 'node:fs';
import path from 'node:path';
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { config } from './config.js';
import { db } from './db.js';
import { diarioDoRegistro, primeiroComDiario } from './diario.js';

export const pastaRegistros = path.join(path.dirname(path.resolve(config.banco)), 'registros');

const todas = db.prepare('SELECT * FROM epocas ORDER BY numero');
// ultimo.json = o registro EM VIGOR (o que os saques usam); um registro proposto e ainda esperando
// tem o próprio <n>.json, para qualquer pessoa conferir durante a espera
const temValeu = () => Boolean(db.prepare("SELECT 1 FROM pragma_table_info('epocas') WHERE name = 'valeu'").get());
const emVigor = () => db.prepare(temValeu() ? 'SELECT * FROM epocas WHERE valeu = 1 ORDER BY numero DESC LIMIT 1' : 'SELECT * FROM epocas ORDER BY numero DESC LIMIT 1').get();

/** Monta o conteúdo público de um registro a partir da linha da tabela epocas. */
export function registroPublico(e) {
  const arvore = StandardMerkleTree.load(JSON.parse(e.arvore));
  const saldos = [...arvore.entries()].map(([, v]) => [v[0].toLowerCase(), String(v[1])]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const desde = primeiroComDiario();
  const v2 = desde !== null && e.numero >= desde;
  return {
    formato: v2 ? 'grao-registro-v2' : 'grao-registro-v1',
    explicacao: 'Lista de quem tem direito a sacar quanto GRAO (em unidades de 10^-18), acumulado desde o início. A raiz de Merkle destes saldos (StandardMerkleTree, folhas [address, uint256]) é a gravada no contrato.',
    chainId: config.chainId,
    contrato: config.contrato || null,
    registro: e.numero,
    blocos: e.blocos,
    distribuido: e.distribuido,
    raiz: e.raiz,
    hashBloco: e.hash_bloco || null, // hash do bloco número `blocos`, gravado no contrato junto
    tx: e.tx, // transação que propôs este registro
    criadoEm: e.criada_em,
    ...(e.valida_em ? { validaEm: e.valida_em } : {}), // a partir de quando vale (versão 3 do contrato)
    saldos,
    // v2: tudo o que mudou quem recebe o quê desde o registro anterior, em ordem (ver servidor/src/diario.js).
    // Com os blocos + este diário + os eventos da rede, a raiz pode ser refeita do zero (comum/conferir.js).
    ...(v2 ? { diario: diarioDoRegistro(e.numero) } : {}),
  };
}

function gravarAtomico(arq, texto) {
  const tmp = arq + '.tmp';
  fs.writeFileSync(tmp, texto);
  fs.renameSync(tmp, arq);
}

/** Grava <n>.json e ultimo.json. Chamado depois de cada publicação. */
export function exportarRegistro(e) {
  fs.mkdirSync(pastaRegistros, { recursive: true });
  const texto = JSON.stringify(registroPublico(e), null, 1) + '\n';
  gravarAtomico(path.join(pastaRegistros, `${e.numero}.json`), texto);
  const u = emVigor();
  if (u && u.numero === e.numero) gravarAtomico(path.join(pastaRegistros, 'ultimo.json'), texto);
}

/** Regrava ultimo.json com o registro em vigor (quando um registro proposto passa a valer). */
export function exportarUltimo() {
  const u = emVigor();
  if (u && u.arvore) exportarRegistro(u);
}

/** Apaga o arquivo de um registro proposto que foi cancelado na rede. */
export function apagarRegistro(n) {
  const arq = path.join(pastaRegistros, `${Number(n)}.json`);
  if (fs.existsSync(arq)) fs.renameSync(arq, arq + `.cancelado-${Date.now()}`);
}

/** Na partida: cria os arquivos que faltarem (registros antigos, ou depois de restaurar um backup). */
export function exportarFaltantes() {
  fs.mkdirSync(pastaRegistros, { recursive: true });
  let n = 0;
  const linhas = todas.all();
  for (const e of linhas) {
    // registro antigo sem a árvore no banco: o arquivo dele já existe (e está no B2)
    if (e.arvore && !fs.existsSync(path.join(pastaRegistros, `${e.numero}.json`))) { exportarRegistro(e); n++; }
  }
  const u = emVigor();
  if (u && u.arvore) exportarRegistro(u); // garante que ultimo.json é mesmo o registro em vigor
  return n;
}

/** Conteúdo de um registro já exportado (para a API). */
export function lerRegistro(nome) {
  const arq = path.join(pastaRegistros, nome === 'ultimo' ? 'ultimo.json' : `${Number(nome)}.json`);
  return fs.existsSync(arq) ? fs.readFileSync(arq, 'utf8') : null;
}
