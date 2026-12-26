// Cópia da lista de saldos para FORA do servidor antes de o registro ir para a rede.
//
// O contrato guarda só a raiz: sem a lista, ninguém consegue montar a prova para sacar. Antes, a lista só
// era copiada depois do envio; se o servidor se perdesse nesse intervalo, o contrato ficaria com uma raiz
// que ninguém conseguiria refazer. Agora:
//   1. a lista vai para dados/propostas/<raiz>.json, com a publicação pendente já gravada no banco;
//   2. o programa de cópia (scripts/copia-antes-do-envio.sh, fora deste processo, que não tem a senha
//      da cópia) manda a lista e o banco para fora e cria dados/propostas/<raiz>.ok;
//   3. só então o registro é enviado.
// Um banco restaurado dessa cópia já traz a pendente: o servidor acha o registro na rede e segue sozinho.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { lerEstado, gravarEstado } from './db.js';
import { pesado } from './pesado.js';

export const pastaPropostas = path.join(path.dirname(path.resolve(config.banco)), 'propostas');
const agora = () => Math.floor(Date.now() / 1000);
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/** Apaga as propostas antigas da pasta (as cópias de fora ficam). */
export function limparPropostas(menos = null) {
  if (!fs.existsSync(pastaPropostas)) return;
  for (const f of fs.readdirSync(pastaPropostas)) if (!menos || !f.startsWith(menos)) fs.rmSync(path.join(pastaPropostas, f), { force: true });
}

/** Grava a lista proposta e espera a cópia de fora. true = pode enviar; false = tentar de novo depois. */
export async function copiarAntesDeEnviar(raiz, registro) {
  if (!config.copiaAntesS) return true;
  limparPropostas(raiz);
  const ok = path.join(pastaPropostas, `${raiz}.ok`);
  await pesado('registro', 'exportarProposta', { registro });
  const ate = Date.now() + config.copiaAntesS * 1000;
  while (Date.now() < ate) {
    if (fs.existsSync(ok)) { gravarEstado('copia_falha_desde', 0); return true; }
    await dormir(1000);
  }
  let desde = Number(lerEstado('copia_falha_desde', '0'));
  if (!desde) { desde = agora(); gravarEstado('copia_falha_desde', desde); }
  const ha = agora() - desde;
  if (ha < config.copiaDesisteS) {
    console.error(`a cópia da lista para fora não foi confirmada em ${config.copiaAntesS} s: o registro não foi enviado e será tentado de novo`);
    return false;
  }
  console.error(`ATENÇÃO: a cópia para fora falha há ${Math.round(ha / 60)} min. O registro vai ser enviado mesmo assim, para não travar os saques`);
  return true;
}
