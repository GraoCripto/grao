// Motor da mineração no site, usado pela página Minerar e pela barrinha das outras páginas
// (js/barra-mineracao.js). Quem liga a mineração fica marcado em localStorage ('grao-minerando'), e
// cada página que abre continua de onde a anterior parou. Só uma aba mina por vez (trava do navegador),
// e na troca de página as shares ainda não entregues vão para o servidor com sendBeacon.
import { comVersao } from './versao.js';
import { criarCliente } from '../../comum/cliente.js';
import { t } from './util.js';

export const ehCelular = (navigator.userAgentData && navigator.userAgentData.mobile) || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const nucleos = Math.max(1, navigator.hardwareConcurrency || 2);

/** Os três ritmos, no processador ou na placa de vídeo (um trabalhador só; a intensidade vira descanso). */
export function modos(gpu, carregando = false) {
  if (gpu) return {
    leve: { n: 1, duty: 0.25, desc: t('Placa de vídeo com folga: ela trabalha 1 parte e descansa 3.', 'Graphics card with room to spare: it works 1 part and rests 3.') },
    medio: { n: 1, duty: 0.6, desc: t('Placa de vídeo em ritmo médio. O ventilador pode ligar.', 'Graphics card at a medium pace. The fan may turn on.') },
    maximo: { n: 1, duty: 1, desc: t('Placa de vídeo em força total. Esquenta e gasta mais energia.', 'Graphics card at full power. Runs hot and uses more energy.') },
  };
  const metade = Math.max(1, Math.floor(nucleos / 2)), quase = Math.max(1, nucleos - 1);
  return {
    leve: { n: 1, duty: ehCelular && !carregando ? 0.3 : 0.5, desc: ehCelular ? t('Um pedaço de um núcleo, para não esquentar o celular.', 'Part of one core, so the phone does not heat up.') : t('Meio núcleo. Você quase não percebe.', 'Half a core. You will barely notice it.') },
    medio: { n: metade, duty: 0.8, desc: t(`${metade} de ${nucleos} núcleos. O ventilador pode ligar.`, `${metade} of ${nucleos} cores. The fan may turn on.`) },
    maximo: { n: quase, duty: 1, desc: t(`${quase} de ${nucleos} núcleos, força total. Esquenta e gasta mais energia.`, `${quase} of ${nucleos} cores, full power. Runs hot and uses more energy.`) },
  };
}

// ---- preferências guardadas no navegador
const ler = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const gravar = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch {} };
export const CHAVE_MINERANDO = 'grao-minerando';

/** A mineração ligada neste navegador ({ conta, modo }) ou null. */
export function lerMineracao() {
  try {
    const v = JSON.parse(ler(CHAVE_MINERANDO));
    return v && /^0x[0-9a-f]{40}$/.test(v.conta) && ['leve', 'medio', 'maximo'].includes(v.modo) ? v : null;
  } catch { return null; }
}
export function salvarMineracao(v) { gravar(CHAVE_MINERANDO, v ? JSON.stringify({ conta: v.conta, modo: v.modo }) : null); }
/** Placa de vídeo: preferência da pessoa; sem escolha, ligada no computador e desligada no celular. */
export function prefereGpu() { const p = ler('grao-gpu'); return p === null ? !ehCelular : p === '1'; }
export function salvarPrefGpu(v) { gravar('grao-gpu', v ? '1' : '0'); }
/** Continuar com a aba escondida: mesma regra (no celular o sistema congela a página de qualquer jeito). */
export function continuarEscondida() { const p = ler('grao-fundo'); return p === null ? !ehCelular : p === '1'; }
export function salvarContinuarEscondida(v) { gravar('grao-fundo', v ? '1' : '0'); }

/** Há uma placa de vídeo de verdade (não a simulada por software) liberada para o site? */
export async function temPlaca() {
  try {
    if (!navigator.gpu) return false;
    const ad = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    return Boolean(ad && !(ad.info && ad.info.isFallbackAdapter) && !ad.isFallbackAdapter);
  } catch { return false; }
}

/**
 * Trava entre abas: só a aba que tem a trava mina. Devolve { soltar } ou null (outra aba está minerando).
 * Navegador sem a trava (muito antigo): mina sem ela.
 */
export function pegarTrava() {
  if (!navigator.locks || !navigator.locks.request) return Promise.resolve({ soltar() {} });
  return new Promise((ok) => {
    navigator.locks.request('grao-mineracao', { ifAvailable: true }, (trava) => {
      if (!trava) { ok(null); return undefined; }
      return new Promise((soltar) => ok({ soltar }));
    }).catch(() => ok({ soltar() {} }));
  });
}

/**
 * Liga a mineração. A coordenação roda num worker (js/coordenador.js): continua no ritmo certo com a
 * aba escondida ou minimizada. Navegador sem worker dentro de worker: a página coordena.
 *   criarMotor({ api, conta, n, duty, gpu, aoEstado, aoGpuFalhou }) → { iniciar, intensidade, pausar, parar, estado }
 */
export function criarMotor(op) {
  const { api, conta, aoEstado = () => {}, aoGpuFalhou = () => {} } = op;
  let ultimo = { rodando: false, pausado: false, hashrate: 0, sharesMinuto: 0, segundosRestantes: 60, mineradoresAgora: 0, erro: null };

  // cópia das shares ainda não entregues: na troca de página vão com sendBeacon (que o navegador
  // termina de mandar mesmo depois que a página fecha). Uma que já tinha ido conta como repetida.
  const espelho = new Map(); // minuto -> { t, nonces: Set }
  const guardar = (minuto, tt, nonces) => {
    let e = espelho.get(minuto);
    if (!e) espelho.set(minuto, (e = { t: tt, nonces: new Set() }));
    if (tt) e.t = tt;
    for (const x of nonces) e.nonces.add(x);
    for (const m of espelho.keys()) if (m < minuto - 2) espelho.delete(m);
  };
  const enviado = (minuto, nonces) => {
    const e = espelho.get(minuto);
    if (!e) return;
    for (const x of nonces) e.nonces.delete(x);
    if (!e.nonces.size) espelho.delete(minuto);
  };
  function despejar() {
    if (!navigator.sendBeacon) return;
    for (const [minuto, e] of espelho) {
      const l = [...e.nonces];
      for (let i = 0; i < l.length; i += 64) {
        const corpo = JSON.stringify({ conta, minuto, t: e.t, nonces: l.slice(i, i + 64) });
        try { navigator.sendBeacon(api + '/api/shares', new Blob([corpo], { type: 'text/plain' })); } catch {}
      }
    }
    espelho.clear();
  }
  const aoSair = () => { if (ultimo.rodando) despejar(); };
  addEventListener('pagehide', aoSair);

  function naPagina(o) {
    return criarCliente({
      api, conta, trabalhadores: o.n, duty: o.duty,
      criarTrabalhador(aoMensagem) {
        const w = new Worker(comVersao(o.gpu ? '/js/trabalhador-gpu.js' : '/js/trabalhador.js'));
        w.onmessage = (ev) => (ev.data.tipo === 'gpu-falhou' ? aoGpuFalhou(ev.data.erro) : aoMensagem(ev.data));
        return { enviar: (msg) => w.postMessage(msg), encerrar: () => w.terminate() };
      },
      aoAtualizar: (e) => { ultimo = e; aoEstado(e); },
      aoGuardar: guardar,
      aoEnviado: enviado,
    });
  }

  let w;
  try { w = new Worker(comVersao('/js/coordenador.js')); } catch { w = null; }
  let reserva = w ? null : naPagina(op); // cliente na página, se o worker não puder criar trabalhadores
  let pausado = false;
  let aoParar = null;
  const largar = () => removeEventListener('pagehide', aoSair);
  const motor = {
    iniciar() { if (reserva) reserva.iniciar(); else w.postMessage({ tipo: 'iniciar', api, conta, n: op.n, duty: op.duty, gpu: op.gpu }); },
    intensidade(n, duty) { op = { ...op, n, duty }; if (reserva) reserva.intensidade(n, duty); else w.postMessage({ tipo: 'intensidade', n, duty }); },
    pausar(p) { pausado = Boolean(p); if (reserva) reserva.pausar(p); else w.postMessage({ tipo: 'pausar', pausado }); },
    estado: () => (reserva ? reserva.estado() : { ...ultimo }),
    parar() {
      largar();
      if (reserva) { if (w) w.terminate(); return reserva.parar(); }
      return new Promise((fim) => {
        const acabar = () => { w.terminate(); fim(); };
        aoParar = acabar;
        setTimeout(acabar, 10000); // não espera para sempre pelas últimas shares
        w.postMessage({ tipo: 'parar' });
      });
    },
  };
  if (w) {
    const usarReserva = () => { w.terminate(); reserva = naPagina(op); reserva.iniciar(); if (pausado) reserva.pausar(true); };
    w.onmessage = (ev) => {
      const m = ev.data;
      if (m.tipo === 'estado') { ultimo = m.e; aoEstado(m.e); }
      else if (m.tipo === 'guardadas') guardar(m.minuto, m.t, m.nonces);
      else if (m.tipo === 'enviadas') enviado(m.minuto, m.nonces);
      else if (m.tipo === 'gpu-falhou') aoGpuFalhou(m.erro);
      else if (m.tipo === 'parado') { if (m.e) ultimo = m.e; if (aoParar) aoParar(); }
      else if (m.tipo === 'sem-aninhado') usarReserva();
    };
    w.onerror = () => { if (!reserva) usarReserva(); };
  }
  return motor;
}

