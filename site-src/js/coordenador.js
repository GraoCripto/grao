// Web Worker que coordena a mineração da página Minerar (pede o desafio, distribui para os
// trabalhadores, manda as shares). Fica fora da página porque o navegador segura os relógios de uma
// aba escondida ou minimizada (no Chrome, depois de 5 min, uma vez por minuto) e a mineração
// perderia o começo de cada minuto. Os trabalhadores são workers dentro deste worker.
//   entrada: { tipo:'iniciar', api, conta, n, duty, gpu } | { tipo:'intensidade', n, duty } | { tipo:'pausar', pausado } | { tipo:'parar' }
//   saída:   { tipo:'estado', e } | { tipo:'gpu-falhou', erro } | { tipo:'parado', e } | { tipo:'sem-aninhado' }
//            | { tipo:'guardadas'|'enviadas', minuto, t?, nonces }
import { comVersao } from './versao.js';
import { criarCliente } from '../../comum/cliente.js';

let cliente = null;

self.onmessage = async (ev) => {
  const m = ev.data;
  if (m.tipo === 'iniciar') {
    // navegador sem worker dentro de worker: a página coordena como antes
    if (typeof Worker === 'undefined') { self.postMessage({ tipo: 'sem-aninhado' }); return; }
    cliente = criarCliente({
      api: m.api,
      conta: m.conta,
      trabalhadores: m.n,
      duty: m.duty,
      criarTrabalhador(aoMensagem) {
        const w = new Worker(comVersao(m.gpu ? '/js/trabalhador-gpu.js' : '/js/trabalhador.js'));
        w.onmessage = (e) => (e.data.tipo === 'gpu-falhou' ? self.postMessage(e.data) : aoMensagem(e.data));
        return { enviar: (x) => w.postMessage(x), encerrar: () => w.terminate() };
      },
      aoAtualizar: (e) => self.postMessage({ tipo: 'estado', e }),
      // cópia das shares ainda não entregues, para a página mandar se for fechada (js/motor.js)
      aoGuardar: (minuto, t, nonces) => self.postMessage({ tipo: 'guardadas', minuto, t, nonces }),
      aoEnviado: (minuto, nonces) => self.postMessage({ tipo: 'enviadas', minuto, nonces }),
    });
    cliente.iniciar();
  } else if (m.tipo === 'intensidade') {
    if (cliente) cliente.intensidade(m.n, m.duty);
  } else if (m.tipo === 'pausar') {
    if (cliente) cliente.pausar(m.pausado);
  } else if (m.tipo === 'parar') {
    const c = cliente; cliente = null;
    if (c) await c.parar();
    self.postMessage({ tipo: 'parado', e: c ? c.estado() : null });
  }
};
