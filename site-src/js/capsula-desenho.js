// Prancheta da Cápsula: desenhar com o dedo ou o mouse, e mostrar o desenho na carta aberta.
import { LARGURA, ALTURA, GROSSURAS, DESENHO_BYTES_MAX, simplificar, bytesDoTraco } from '../../comum/desenho.js';

// a primeira cor é a tinta do papel; no papel escuro, as outras são mais claras
const CLARO = ['#2a130b', '#c3271b', '#c77700', '#2f7d32', '#1f6f8b', '#a8327a'];
const ESCURO = ['#f2ecd8', '#ff8a7a', '#ffc65c', '#8bd68f', '#8fd0ea', '#f5a3d3'];
export const tintas = (papel) => (papel === 'noite' ? ESCURO : CLARO);

function traco(ctx, t, cores, ate = t.p.length) {
  const p = t.p;
  ctx.strokeStyle = ctx.fillStyle = cores[t.c]; ctx.lineWidth = GROSSURAS[t.g]; ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  if (ate < 2) { ctx.arc(p[0][0], p[0][1], GROSSURAS[t.g] / 2, 0, 7); ctx.fill(); return; }
  ctx.moveTo(p[0][0], p[0][1]);
  for (let i = 1; i < ate - 1; i++) ctx.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
  ctx.lineTo(p[ate - 1][0], p[ate - 1][1]); ctx.stroke();
}
function preparar(canvas) {
  const k = 2; // nítido em telas de celular e na impressão
  canvas.width = LARGURA * k; canvas.height = ALTURA * k;
  const ctx = canvas.getContext('2d'); ctx.setTransform(k, 0, 0, k, 0, 0);
  return ctx;
}
/** Mostra o desenho; com `animar`, ele se refaz traço por traço, na ordem em que foi feito. */
export function mostrar(canvas, tracos, papel, animar = false) {
  const ctx = preparar(canvas), cores = tintas(papel), total = tracos.reduce((s, t) => s + t.p.length, 0);
  const pintar = (quantos) => { ctx.clearRect(0, 0, LARGURA, ALTURA); for (const t of tracos) { if (quantos <= 0) break; traco(ctx, t, cores, Math.min(quantos, t.p.length)); quantos -= t.p.length; } };
  if (!animar) { pintar(total); return; }
  const dura = Math.min(5000, 800 + total * 12); let inicio = null;
  const passo = (agora) => { if (!canvas.isConnected) return; inicio ??= agora; const f = Math.min(1, (agora - inicio) / dura); pintar(Math.ceil(total * f)); if (f < 1) requestAnimationFrame(passo); };
  requestAnimationFrame(passo);
}

/** Prancheta. `aoMudar` é chamada a cada traço pronto, desfeito ou apagado. */
export function criarPrancheta(canvas, aoMudar) {
  const ctx = preparar(canvas);
  let tracos = [], papel = 'classico', cor = 0, grossura = 0, atual = null, quadro = null, dedo = null;
  const pintar = () => { quadro = null; ctx.clearRect(0, 0, LARGURA, ALTURA); for (const t of atual ? [...tracos, atual] : tracos) traco(ctx, t, tintas(papel)); };
  const pedir = () => { quadro ??= requestAnimationFrame(pintar); };
  const usado = () => tracos.reduce((s, t) => s + bytesDoTraco(t) + 2, 0);
  const onde = (e) => { const r = canvas.getBoundingClientRect(); return [Math.max(0, Math.min(LARGURA, ((e.clientX - r.left) / r.width) * LARGURA)), Math.max(0, Math.min(ALTURA, ((e.clientY - r.top) / r.height) * ALTURA))]; };
  canvas.addEventListener('pointerdown', (e) => {
    if (atual || e.button > 0 || usado() > DESENHO_BYTES_MAX - 40) return;
    e.preventDefault(); dedo = e.pointerId; canvas.setPointerCapture(dedo); atual = { c: cor, g: grossura, p: [onde(e)] }; pedir();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!atual || e.pointerId !== dedo) return;
    for (const x of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) atual.p.push(onde(x));
    pedir();
  });
  const fim = (e) => {
    if (!atual || e.pointerId !== dedo) return;
    const t = { ...atual, p: simplificar(atual.p) }; atual = null;
    while (usado() + bytesDoTraco(t) + 2 > DESENHO_BYTES_MAX && t.p.length > 1) t.p = t.p.slice(0, Math.floor(t.p.length * 0.8)); // acabou a tinta
    tracos.push(t); pedir(); aoMudar();
  };
  canvas.addEventListener('pointerup', fim); canvas.addEventListener('pointercancel', fim);
  return {
    tracos: () => tracos,
    por(t) { tracos = t; pedir(); },
    papel(p) { papel = p; pedir(); },
    cor(c) { cor = c; }, grossura(g) { grossura = g; },
    desfazer() { tracos.pop(); pedir(); aoMudar(); },
    limpar() { tracos = []; pedir(); aoMudar(); },
    tinta: () => Math.max(0, Math.round(100 - (usado() / DESENHO_BYTES_MAX) * 100)),
  };
}
