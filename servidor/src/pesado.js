// Manda as tarefas pesadas para o fio separado (fio.js), uma de cada vez em cada fila:
//   registro: montar, conferir e exportar registros. O fio termina logo depois, para devolver a memória;
//   leitura:  ranking e números das páginas. Assim um registro demorado não segura o ranking.
import { Worker } from 'node:worker_threads';
import { config } from './config.js';

const PARADO_MS = { registro: 2_000, leitura: 60_000 };
const MB = { registro: 140, leitura: 64 };
const filas = {};

function novaFila(nome) {
  let fio = null, atual = null, seq = 0, relogio = null;
  const espera = [];
  const terminar = (f, acao) => { if (fio !== f) return; const t = atual; atual = null; if (t) acao(t); proxima(); };
  function abrir() {
    const f = new Worker(new URL('./fio.js', import.meta.url), {
      workerData: { banco: config.banco, chainId: config.chainId, contrato: config.contrato || null, inicio: config.inicio },
      execArgv: [], // não herda opções de linha de comando do processo
      resourceLimits: { maxOldGenerationSizeMb: MB[nome] },
    });
    f.on('message', (m) => { if (m.id === atual?.id) terminar(f, (t) => (m.erro !== undefined ? t.falha(new Error(m.erro)) : t.certo(m.r))); });
    const caiu = (motivo) => { if (fio !== f) return; const t = atual; fio = null; atual = null; t?.falha(new Error(`a tarefa "${t.tarefa}" parou no meio: ${motivo}`)); proxima(); };
    f.on('error', (e) => caiu(e.message));
    f.on('exit', (c) => caiu(`fio terminou (${c})`));
    return f;
  }
  function proxima() {
    if (atual) return;
    atual = espera.shift() || null;
    clearTimeout(relogio);
    if (!atual) {
      fio?.unref();
      relogio = setTimeout(() => { const f = fio; fio = null; f?.terminate(); }, PARADO_MS[nome]);
      relogio.unref();
      return;
    }
    if (!fio) fio = abrir();
    fio.ref();
    fio.postMessage({ id: atual.id, tarefa: atual.tarefa, dados: atual.dados });
  }
  return (tarefa, dados) => new Promise((certo, falha) => { espera.push({ id: ++seq, tarefa, dados, certo, falha }); proxima(); });
}

/** Faz a tarefa no fio separado e devolve o resultado (promessa). */
export function pesado(fila, tarefa, dados) {
  filas[fila] ||= novaFila(fila);
  return filas[fila](tarefa, dados);
}
