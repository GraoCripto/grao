// Cada registro publicado no contrato vira um arquivo público com a lista completa de
// "quem tem direito a quanto". Com esse arquivo, qualquer pessoa reconstrói a árvore de
// Merkle, confere que a raiz é a mesma que está no contrato e saca sozinha, sem depender
// deste servidor (ver site-src/emergencia). O script scripts/backup-grao.sh copia a pasta
// para fora da VPS a cada hora. Quem monta e grava os arquivos é o fio separado (fio.js).
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { db } from './db.js';
import { pesado } from './pesado.js';

export const pastaRegistros = path.join(path.dirname(path.resolve(config.banco)), 'registros');

// ultimo.json = o registro EM VIGOR (o que os saques usam); um registro proposto e ainda esperando
// tem o próprio <n>.json, para qualquer pessoa conferir durante a espera
const emVigor = () => db.prepare("SELECT numero, arvore != '' AS temArvore FROM epocas WHERE valeu = 1 ORDER BY numero DESC LIMIT 1").get();

/** Grava <n>.json e, se for o registro em vigor, ultimo.json. Chamado depois de cada publicação. */
export function exportarRegistro(numero) {
  return pesado('registro', 'exportar', { numero });
}

/** Regrava ultimo.json com o registro em vigor (quando um registro proposto passa a valer). */
export async function exportarUltimo() {
  const u = emVigor();
  if (u && u.temArvore) await exportarRegistro(u.numero);
}

/** Apaga o arquivo de um registro proposto que foi cancelado na rede. */
export function apagarRegistro(n) {
  const arq = path.join(pastaRegistros, `${Number(n)}.json`);
  if (fs.existsSync(arq)) fs.renameSync(arq, arq + `.cancelado-${Date.now()}`);
}

/** Na partida: cria os arquivos que faltarem (registros antigos, ou depois de restaurar um backup). */
export async function exportarFaltantes() {
  fs.mkdirSync(pastaRegistros, { recursive: true });
  // registro antigo sem a árvore no banco: o arquivo dele já existe (e está no B2)
  const faltam = db.prepare("SELECT numero FROM epocas WHERE arvore != '' ORDER BY numero").all()
    .filter((e) => !fs.existsSync(path.join(pastaRegistros, `${e.numero}.json`)));
  for (const e of faltam) await exportarRegistro(e.numero);
  await exportarUltimo(); // garante que ultimo.json é mesmo o registro em vigor
  return faltam.length;
}

/** Conteúdo de um registro já exportado (para a API). */
export function lerRegistro(nome) {
  const arq = path.join(pastaRegistros, nome === 'ultimo' ? 'ultimo.json' : `${Number(nome)}.json`);
  return fs.existsSync(arq) ? fs.readFileSync(arq, 'utf8') : null;
}
