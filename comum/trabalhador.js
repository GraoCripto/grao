// Laço de um trabalhador (Web Worker no navegador, worker_thread no Node).
// Procura nonces em lotes curtos e descansa entre eles conforme a intensidade (duty),
// para não esquentar a máquina. Mensagens:
//   entrada: { tipo:'desafio', minuto, desafio, conta, t } | { tipo:'intensidade', duty } | { tipo:'parar' }
//   saída:   { tipo:'lote', minuto, achados:[string], feitos }
import { criarHasher, hexParaBytes } from './hasher.js';

const LOTE = 20_000;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

export function iniciarTrabalhador(enviar) {
  let atual = null; // { minuto, t, hasher, lo, hi }
  let duty = 0.5;
  let ativo = true;
  let pausado = false;

  async function laco() {
    while (ativo) {
      if (!atual || pausado) { await dormir(200); continue; }
      const tarefa = atual;
      const t0 = Date.now();
      const r = tarefa.hasher.buscar(tarefa.lo, tarefa.hi, LOTE, tarefa.t);
      tarefa.lo = r.lo; tarefa.hi = r.hi;
      const gasto = Date.now() - t0;
      enviar({ tipo: 'lote', minuto: tarefa.minuto, achados: r.achados.map(String), feitos: LOTE, ms: gasto });
      // descanso proporcional: com duty 0,25 trabalha 1 parte e descansa 3
      const pausa = duty >= 1 ? 0 : Math.round((gasto * (1 - duty)) / Math.max(duty, 0.05));
      await dormir(Math.max(pausa, 1));
    }
  }

  function receber(msg) {
    if (msg.tipo === 'desafio') {
      atual = {
        minuto: msg.minuto,
        t: msg.t,
        hasher: criarHasher(hexParaBytes(msg.desafio), hexParaBytes(msg.conta)),
        lo: 0,
        hi: (Math.random() * 4294967296) >>> 0, // cada trabalhador procura numa faixa diferente
      };
    } else if (msg.tipo === 'intensidade') {
      duty = Math.min(1, Math.max(0.05, msg.duty));
    } else if (msg.tipo === 'pausar') {
      pausado = Boolean(msg.pausado);
    } else if (msg.tipo === 'parar') {
      ativo = false;
    }
  }

  laco();
  return receber;
}
