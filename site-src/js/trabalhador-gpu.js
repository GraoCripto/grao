// Web Worker que minera na placa de vídeo (WebGPU). Mesmas mensagens do trabalhador do processador:
//   entrada: { tipo:'desafio', minuto, desafio, conta, t } | { tipo:'intensidade', duty } | { tipo:'pausar' } | { tipo:'parar' }
//   saída:   { tipo:'lote', minuto, achados:[string], feitos, ms } | { tipo:'gpu-pronta', nome } | { tipo:'gpu-falhou', erro }
// Cada share achada pela placa é conferida aqui no processador antes de sair.
import { criarHasher, hexParaBytes, zerosIniciais } from '../../comum/hasher.js';
import { criarHasherGpu } from '../../comum/hasher-gpu.js';

const ALVO_MS = 60; // cada chamada à placa dura ~60 ms: a tela não trava e o descanso funciona
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const DOIS32 = 4294967296;

let atual = null; // { minuto, t, conferir, lo, hi }
let duty = 0.5;
let ativo = true;
let pausado = false;
let gpu = null;
let grupos = 4;

function falhou(e) {
  ativo = false;
  self.postMessage({ tipo: 'gpu-falhou', erro: String((e && e.message) || e) });
  if (gpu) gpu.destruir();
}

async function laco() {
  try {
    gpu = await criarHasherGpu(self.navigator && self.navigator.gpu);
    if (!gpu) return falhou('sem placa de vídeo compatível');
    gpu.device.lost.then((i) => { if (ativo) falhou('a placa de vídeo parou: ' + (i && i.message)); });
    self.postMessage({ tipo: 'gpu-pronta' });
  } catch (e) { return falhou(e); }

  while (ativo) {
    if (!atual || pausado) { await dormir(200); continue; }
    const tarefa = atual;
    if (!tarefa.preparado) { gpu.preparar(tarefa.d, tarefa.c); tarefa.preparado = true; }
    // o lo não pode dar a volta dentro de uma chamada: se não couber, passa para o próximo hi
    let n = grupos * gpu.porGrupo;
    if (tarefa.lo + n > DOIS32) { tarefa.lo = 0; tarefa.hi = (tarefa.hi + 1) >>> 0; }
    const lo = tarefa.lo, hi = tarefa.hi;
    const t0 = performance.now();
    let r;
    try { r = await gpu.buscar(lo, hi, grupos, tarefa.t); } catch (e) { return falhou(e); }
    const gasto = performance.now() - t0;
    tarefa.lo = lo + n;

    // confere no processador; se a placa errar, para de usá-la
    const achados = [];
    for (const l of r.achados) {
      const [h0, h1] = tarefa.conferir.hash(l | 0, hi | 0);
      if (zerosIniciais(h0, h1) < tarefa.t) return falhou('a placa de vídeo calculou errado');
      achados.push(String(BigInt(hi) * 4294967296n + BigInt(l)));
    }
    self.postMessage({ tipo: 'lote', minuto: tarefa.minuto, achados, feitos: n, ms: Math.round(gasto) });

    // ajusta o tamanho da chamada para ~ALVO_MS
    if (gasto < ALVO_MS / 2 && grupos < gpu.maxGrupos) grupos = Math.min(gpu.maxGrupos, grupos * 2);
    else if (gasto > ALVO_MS * 2 && grupos > 1) grupos = Math.max(1, grupos >> 1);

    const pausa = duty >= 1 ? 0 : Math.round((gasto * (1 - duty)) / Math.max(duty, 0.05));
    await dormir(Math.max(pausa, 1));
  }
}

self.onmessage = (ev) => {
  const msg = ev.data;
  if (msg.tipo === 'desafio') {
    const d = hexParaBytes(msg.desafio), c = hexParaBytes(msg.conta);
    atual = { minuto: msg.minuto, t: msg.t, d, c, preparado: false, conferir: criarHasher(d, c), lo: 0, hi: (Math.random() * DOIS32) >>> 0 };
  } else if (msg.tipo === 'intensidade') {
    duty = Math.min(1, Math.max(0.05, msg.duty));
  } else if (msg.tipo === 'pausar') {
    pausado = Boolean(msg.pausado);
  } else if (msg.tipo === 'parar') {
    ativo = false;
    if (gpu) gpu.destruir();
  }
};

laco();
