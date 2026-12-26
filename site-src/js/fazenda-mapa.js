// O mapa da Fazenda: arrastar, aproximar, tocar. Desenha num <canvas>, com cada objeto virando imagem uma vez só
// (assim aguenta centenas de lotes). Não decide nada: avisa a página em que quadradinho a pessoa tocou.
import { ALTURA_OBRA, desenho, svgDe, ponto, LARG, ALT, TINTAS } from './fazenda-sprites.js';
import { estagio } from './fazenda-desenho.js';
import * as R from '../../comum/fazenda.js';

const CHAO = {
  florada: { fora: '#7dbb45', sede: '#97d354', morro: '#83c06a', rio: '#a6d86a', pomar: '#8fce5c' },
  colheita: { fora: '#a3ab45', sede: '#c2cb55', morro: '#b5b25e', rio: '#cbd06a', pomar: '#bcc858' },
  seca: { fora: '#bd9a4a', sede: '#dab866', morro: '#c9a061', rio: '#d5c070', pomar: '#d3b460' },
  chuva: { fora: '#3f8a45', sede: '#5aa850', morro: '#4c9760', rio: '#66b161', pomar: '#549f4d' },
};
const PLANO = new Set(['caminho', 'lago']); // fica no chão: sempre atrás dos outros
const ESCALA = 2; // as imagens são guardadas com o dobro do tamanho, para não borrar de perto

// A vila fica do outro lado do rio: a rua no meio, quatro obras atrás e três na frente; a ponte liga à fazenda.
const RUA = -R.FAIXA - 11.4, PONTE = 3;
const LUGAR = [[RUA - 2.6, 3], [RUA - 2.6, -1.6], [-R.FAIXA - 3.8, PONTE], [RUA + 2.4, 7.4], [RUA + 2.4, -6], [RUA - 2.6, 7.6], [RUA + 2.4, -1.6], [RUA - 2.6, -6.2]];
const JARDIM = [[RUA - 5, -8], [RUA - 5.2, 1], [RUA - 5, 5.4], [RUA - 4.6, 10.4], [RUA + 1.6, 10.6], [RUA - 1, -9.6], [RUA + 3.4, -9.4]];

export function criarMapa(tela, { aoTocar, aoMirar }) {
  const cx = tela.getContext('2d'), quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let larg = 0, alt = 0, dpr = 1, z = 0.7, ox = 0, oy = 0; // z: aproximação; ox, oy: onde fica o ponto 0,0
  let e = null, estacao = 'florada', dias = 0, base = 0, fantasma = null, placas = null, vila = null, cursor = null, sujo = true, voos = [], centrado = false;

  // ---- imagens
  const figuras = new Map();
  function figura(chave) {
    let f = figuras.get(chave);
    if (f) return f;
    const { caixa } = desenho(chave), img = new Image();
    f = { caixa, pronta: null };
    if (figuras.size > 600) figuras.clear();
    figuras.set(chave, f);
    img.onload = () => { const c = document.createElement('canvas'); c.width = caixa[2] * ESCALA; c.height = caixa[3] * ESCALA; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); f.pronta = c; sujo = true; };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgDe(chave));
    return f;
  }
  const por = (chave, x, y, sempre = false) => { const f = figura(chave), [a, b, w, h] = f.caixa; if (f.pronta && (sempre || visivel(x + a, y + b, w, h))) cx.drawImage(f.pronta, x + a, y + b, w, h); };
  const visivel = (x, y, w, h) => (x + w) * z + ox > 0 && x * z + ox < larg && (y + h) * z + oy > 0 && y * z + oy < alt;
  const quadra = (x0, y0, x1, y1, cor) => { cx.beginPath(); for (const [a, b] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) cx.lineTo(...ponto(a, b)); cx.closePath(); cx.fillStyle = cor; cx.fill(); };

  // ---- contas de lugar
  const doDedo = (px, py) => { const x = (px - ox) / z, y = (py - oy) / z; return [x, y]; };
  const quadradinho = (x, y) => [Math.floor((x / LARG + y / ALT) / 2), Math.floor((y / ALT - x / LARG) / 2)];
  /** O objeto debaixo do dedo: primeiro os altos (de trás da copa também conta), depois o chão. */
  function alvo(px, py) {
    const [x, y] = doDedo(px, py), [qx, qy] = quadradinho(x, y);
    if (vila) for (const i of [3, 5, 6, 0, 4, 1, 7, 2]) { const [a, b] = ponto(...LUGAR[i]), dx = x - a; if (i === 2 ? Math.abs(dx) < 185 && Math.abs(y - b - dx / 2 + 16) < 42 : Math.abs(dx) < 75 && y < b + 35 && y > b - Math.max(60, comoEsta(i) === 'depois' ? 0 : ALTURA_OBRA[i])) return { x: qx, y: qy, objeto: null, obra: i }; }
    for (const b of [...ordem()].reverse()) {
      const [cxo, cyo] = ponto(b.x + b.t / 2, b.y + b.t / 2), dx = Math.abs(x - cxo), dy = cyo - y;
      if (b.tipo === 'lote' ? b.o.c && fase(b.o) >= 2 && dx < 26 && dy > 0 && dy < 50 : b.tipo === 'casa' ? dx < 100 && dy > 0 && dy < 100 : !PLANO.has(b.o.id) && b.o.id !== 'terreiro' && dx < 26 && dy > 0 && dy < (/ipe|eira$|arvore/.test(b.o.id) ? 105 : 50)) return { x: b.x, y: b.y, objeto: b };
    }
    const b = R.objetoEm(e, qx, qy);
    return b ? { x: b.x, y: b.y, objeto: b } : { x: qx, y: qy, objeto: null };
  }
  const passou = () => (performance.now() - base) / 1000;
  /** Um lote agora: { c, falta, agua, parte, molhada } (ou só o lugar, se vazio). */
  function lote(l) { if (!l.c) return l; const dt = passou(), n = R.crescer({ falta: l.falta, ult: 0, agua: l.agua }, dt); return { ...l, falta: n.falta, agua: Math.max(0, l.agua - dt), parte: 1 - n.falta / l.total, molhada: l.agua > dt }; }
  const fase = (l) => estagio(lote(l).parte);
  const rendeu = (o) => R.COISAS[o.id].rende && o.falta <= passou();
  let ordenados = null;
  const plano = (b) => b.tipo === 'lote' || (b.tipo === 'coisa' && PLANO.has(b.o.id));
  function ordem() { if (!ordenados) ordenados = R.objetos(e).sort((a, b) => (a.x + a.y + a.t) - (b.x + b.y + b.t) || a.x - b.x); return ordenados; }

  // ---- o rio: faz curvas, passa por fora da terra e segue além da vista
  const meio = (v) => -R.FAIXA - 3.7 + 0.7 * Math.sin(v * 0.42) + 0.3 * Math.sin(v * 0.95 + 1);
  const meia = (v) => (estacao === 'seca' ? 1.15 : 1.75) + 0.2 * Math.sin(v * 0.7 + 2);
  function rio(T) {
    const de = -R.FAIXA - 130, ate = T + 130;
    const faixa = (folga, cor) => {
      cx.beginPath();
      for (let v = de; v <= ate; v += 0.6) cx.lineTo(...ponto(meio(v) - meia(v) - folga, v));
      for (let v = ate; v >= de; v -= 0.6) cx.lineTo(...ponto(meio(v) + meia(v) + folga, v));
      cx.closePath(); cx.fillStyle = cor; cx.fill();
    };
    faixa(0.42, '#d9c790'); faixa(0.12, '#8fd6ea'); faixa(-0.18, '#4fb3dc'); faixa(-0.75, '#3a9fd0');
    // marolas: arcos curtos e desencontrados, atravessando a correnteza
    cx.strokeStyle = '#d6f3fb'; cx.lineWidth = 2.6; cx.lineCap = 'round'; cx.globalAlpha = 0.75; cx.beginPath();
    for (let v = -R.FAIXA - 40, i = 0; v < T + 40; v += 1.35, i++) {
      const [x, y] = ponto(meio(v) + [-0.8, 0.5, -0.1, 0.9, -0.5][i % 5] * (meia(v) - 0.5), v), l = 9 + (i * 7) % 8;
      cx.moveTo(x - l, y); cx.quadraticCurveTo(x - l / 2, y - 6, x, y); cx.quadraticCurveTo(x + l / 2, y + 6, x + l, y);
    }
    cx.stroke(); cx.globalAlpha = 1;
    for (let v = -R.FAIXA - 40, i = 0; v < T + 40; v += 2.3, i++) { const lado = i % 2 ? 1 : -1; por(['junco', 'pedra', 'junco', 'vitoria', 'pedra'][i % 5], ...ponto(meio(v) + lado * (meia(v) + (i % 5 === 3 ? -0.6 : 0.1)), v)); }
  }

  // ---- a vila
  /** 'pronta', 'obra' ou 'depois'. Passadas as oito, a vila fica toda de pé e a obra da semana é uma reforma. */
  function comoEsta(i) { const n = vila.obras % 8, volta = vila.obras >= 8; return !vila.batida && i === n ? 'obra' : volta || i < n ? 'pronta' : 'depois'; }
  function ruas() {
    quadra(RUA - 0.7, -9, RUA + 0.7, 10, '#dcc290');
    quadra(RUA, PONTE - 0.5, -R.FAIXA - 6.6, PONTE + 0.5, '#dcc290');
    for (let i = 0; i < 8; i++) if (i !== 2) { const [u, v] = LUGAR[i]; quadra(Math.min(u, RUA), v - 0.3, Math.max(u, RUA), v + 0.3, '#dcc290'); }
  }
  function obra(i) {
    const [x, y] = ponto(...LUGAR[i]), est = comoEsta(i);
    if (est === 'pronta') return por('obra:' + i, x, y);
    if (est === 'depois' || vila.obras < 8) por('fundacao:' + i, x, y);
    if (est === 'depois') return;
    if (vila.obras < 8) { // sobe conforme as sacas entram
      const h = (ALTURA_OBRA[i] + 85) * Math.max(0.12, vila.parte);
      // a ponte avança da fazenda para a vila; as outras sobem do chão
      cx.save(); cx.beginPath(); if (i === 2) { const w = 440 * Math.max(0.12, vila.parte); cx.rect(x + 220 - w, y - 140, w, 280); } else cx.rect(x - 230, y + 85 - h, 460, h + 60); cx.clip(); por('obra:' + i, x, y); cx.restore();
    } else por('obra:' + i, x, y);
    por('andaime:' + i, x, y);
  }
  /** Letreiro escuro acima de (x, y), sempre do mesmo tamanho na tela. De longe, só a primeira linha. */
  function letreiro(x, y, nome, linha) {
    const longe = z < 0.4, h = longe ? 24 : 40;
    cx.save(); cx.translate(x, y); cx.scale(1 / z, 1 / z); cx.textAlign = 'center'; cx.font = '700 13px Inter, system-ui, sans-serif';
    const w = Math.max(cx.measureText(nome).width, longe ? 0 : cx.measureText(linha).width) + (longe ? 14 : 20), tx = x * z + ox;
    if (tx > 0 && tx < larg) cx.translate(Math.max(w / 2 + 6, Math.min(larg - w / 2 - (y * z + oy > alt - 215 ? 64 : 6), tx)) - tx, 0); // à vista, não sai cortado pelos lados
    cx.fillStyle = '#2a130be6'; cx.beginPath(); if (cx.roundRect) cx.roundRect(-w / 2, -2 - h, w, h, 9); else cx.rect(-w / 2, -2 - h, w, h); cx.fill();
    cx.fillStyle = '#fff'; cx.fillText(nome, 0, longe ? -9 : -26);
    if (!longe) { cx.fillStyle = '#ffd97a'; cx.font = '600 12px Inter, system-ui, sans-serif'; cx.fillText(linha, 0, -10); }
    cx.restore();
  }

  // ---- desenho
  /** O pato dá voltas no lago, mais devagar e mais depressa, balançando. Quem pede menos movimento vê ele parado. */
  let nadando = false;
  function nadar(o, x, y) {
    if (!visivel(x - 140, y - 70, 280, 140)) return;
    nadando = !quieto;
    const s = quieto ? 0 : performance.now() / 1000 + o.x * 7.3 + o.y * 4.1, a = 2.4 + s * 0.34 + 0.55 * Math.sin(s * 0.5);
    const px = x - 12 + 64 * Math.cos(a), py = y + 12 + 20 * Math.sin(a);
    const lado = Math.sin(a) * 5, vira = Math.sign(lado || 1) * Math.max(0.3, Math.min(1, Math.abs(lado))); // o desenho olha para a esquerda
    cx.save(); cx.translate(px, py); cx.strokeStyle = '#d9f3fb'; cx.lineWidth = 2.5;
    for (const i of [0, 0.5]) { const k = (s * 0.45 + i) % 1; cx.globalAlpha = 0.7 * (1 - k); cx.beginPath(); cx.ellipse(vira * 10 * k, -4, 24 + 20 * k, 7 + 7 * k, 0, 0, 7); cx.stroke(); }
    cx.globalAlpha = 1; cx.scale(vira, 1); cx.rotate(quieto ? 0 : 0.05 * Math.sin(s * 2.6)); por('pato', 0, 3 + (quieto ? 0 : 1.5 * Math.sin(s * 2.1)), true); cx.restore();
  }
  function desenhar() {
    nadando = false;
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cor = CHAO[estacao] || CHAO.florada;
    cx.fillStyle = cor.fora; cx.fillRect(0, 0, larg, alt);
    if (!e) return;
    cx.setTransform(dpr * z, 0, 0, dpr * z, dpr * ox, dpr * oy);
    const T = e.T, F = R.FAIXA;
    // a terra tem uma beirada, para parecer um pedaço de chão
    cx.save(); cx.translate(0, 16); quadra(-F, -F, T, T, '#0003'); cx.restore();
    for (const id of ['pomar', 'morro', 'rio', 'sede']) quadra(...R.cantos(id, T), id === 'sede' || e.zonas.includes(id) ? cor[id] : cor.fora);
    // xadrez bem leve só onde se pode usar
    const [ax, ay] = [quadradinho(...doDedo(0, 0)), quadradinho(...doDedo(larg, alt))], [bx, by] = [quadradinho(...doDedo(larg, 0)), quadradinho(...doDedo(0, alt))];
    const x0 = Math.max(-F, Math.min(ax[0], ay[0], bx[0], by[0])), x1 = Math.min(T, Math.max(ax[0], ay[0], bx[0], by[0]) + 1), y0 = Math.max(-F, Math.min(ax[1], ay[1], bx[1], by[1])), y1 = Math.min(T, Math.max(ax[1], ay[1], bx[1], by[1]) + 1);
    if (z > 0.3) for (let x = x0; x < x1; x++) for (let y = y0; y < y1; y++) if ((x + y) & 1) { const zn = R.zonaDe(x, y, T); if (zn === 'sede' || e.zonas.includes(zn)) quadra(x, y, x + 1, y + 1, fantasma ? '#ffffff30' : '#ffffff14'); }
    if (vila) ruas();
    rio(T);
    if (vila) for (const o of [...LUGAR.map((p, i) => ({ k: p[0] + p[1], f: () => obra(i) })), ...JARDIM.map((p) => ({ k: p[0] + p[1], f: () => por('arvore', ...ponto(...p)) }))].sort((a, b) => a.k - b.k)) o.f();
    const objs = ordem();
    for (const b of objs) if (plano(b)) { const [x, y] = ponto(b.x + b.t / 2, b.y + b.t / 2); por(b.tipo === 'lote' ? 'terra:' + (lote(b.o).molhada ? 1 : 0) : b.o.id === 'lago' ? 'lago-agua' : b.o.id, x, y); if (b.o.id === 'lago') nadar(b.o, x, y); }
    if (fantasma) for (let i = 0; i < fantasma.t; i++) for (let j = 0; j < fantasma.t; j++) quadra(fantasma.x + i, fantasma.y + j, fantasma.x + i + 1, fantasma.y + j + 1, fantasma.ok ? '#ffffff99' : '#e0301e99');
    // em pé: objetos e mato das áreas fechadas, de trás para a frente
    const pe = objs.filter((b) => b.tipo !== 'lote' && !plano(b)).map((b) => ({ k: b.x + b.y + b.t, p: ponto(b.x + b.t / 2, b.y + b.t / 2), c: b.tipo === 'casa' ? `casa:${b.o.nivel}:${b.o.parede}:${b.o.telhado}:${b.o.porta}` : b.o.id === 'arvoremina' ? 'mina:' + dias : b.o.id, o: b.o }));
    for (const b of objs) if (b.tipo === 'lote' && b.o.c) pe.push({ k: b.x + b.y + 1, p: ponto(b.x + 0.5, b.y + 0.5), c: `pe:${b.o.c}:${fase(b.o)}` });
    for (const id of Object.keys(R.ZONAS)) if (!e.zonas.includes(id)) {
      const [a, b, c, d] = R.cantos(id, T), mx = Math.floor((a + c) / 2), my = Math.floor((b + d) / 2);
      for (let x = a; x < c; x += 2) for (let y = b; y < d; y += 2) if (Math.abs(x + 1 - mx) > 2 || Math.abs(y + 1 - my) > 2) pe.push({ k: x + y + 2, p: ponto(x + 1, y + 1), c: 'mato' });
      pe.push({ k: mx + my + 1, p: ponto(mx, my), c: 'placa' });
    }
    pe.sort((a, b) => a.k - b.k);
    for (const o of pe) por(o.c, ...o.p);
    // por cima: crescimento, água e o que já dá para colher
    if (z > 0.34) for (const b of objs) {
      const [x, y] = ponto(b.x + 0.5, b.y + 0.5);
      if (!visivel(x - 50, y - 120, 100, 150)) continue;
      if (b.tipo === 'lote' && b.o.c) {
        const l = lote(b.o);
        if (l.parte >= 1) continue;
        cx.fillStyle = '#0007'; cx.fillRect(x - 22, y + 11, 44, 7); cx.fillStyle = l.molhada ? '#6fd0f5' : '#ffc93c'; cx.fillRect(x - 21, y + 12, 42 * l.parte, 5);
      } else if (b.tipo === 'coisa' && rendeu(b.o)) {
        const h = /eira$/.test(b.o.id) ? 132 : 62;
        cx.beginPath(); cx.arc(x, y - h, 12, 0, 7); cx.fillStyle = '#fff'; cx.fill(); cx.beginPath(); cx.arc(x, y - h, 8.5, 0, 7); cx.fillStyle = '#ffb21a'; cx.fill();
      }
    }
    // o que é cada área fechada e quanto custa abrir
    for (const id of Object.keys(R.ZONAS)) if (placas && !e.zonas.includes(id)) {
      const [a, b, c, d] = R.cantos(id, T);
      letreiro(...ponto(Math.floor((a + c) / 2), Math.floor((b + d) / 2), 92), ...placas[id]);
    }
    if (vila && !vila.batida) { const i = vila.obras % 8, [x, y] = ponto(...LUGAR[i]); letreiro(x, y - Math.min(160, ALTURA_OBRA[i] + 6), ...vila.letreiro); }
    if (cursor && document.activeElement === tela) { cx.beginPath(); for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) cx.lineTo(...ponto(cursor[0] + a, cursor[1] + b)); cx.closePath(); cx.strokeStyle = '#0a3cff'; cx.lineWidth = 5; cx.stroke(); }
    if (estacao === 'chuva') { cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.strokeStyle = '#e6f5fa88'; cx.lineWidth = 2; cx.beginPath(); for (let i = 0; i < 70; i++) { const x = (i * 97 + (i % 7) * 31) % (larg + 20), y = Math.floor(i / 10) * alt / 7 + (i * 53) % (alt / 7); cx.moveTo(x, y); cx.lineTo(x - 5, y + 15); } cx.stroke(); }
    // "+3" subindo de cada pé colhido
    const agora = performance.now();
    voos = voos.filter((v) => agora - v.t0 < 1300);
    cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.font = '800 17px Inter, system-ui, sans-serif'; cx.textAlign = 'center'; cx.lineWidth = 4; cx.strokeStyle = '#3a1c0e'; cx.fillStyle = '#ffe27a'; cx.lineJoin = 'round';
    for (const v of voos) { const k = (agora - v.t0) / 1300, [x, y] = ponto(v.x + 0.5, v.y + 0.5), px = x * z + ox, py = y * z + oy - 30 * z - (quieto ? 20 : 46 * k); cx.globalAlpha = 1 - k * k; cx.strokeText(v.txt, px, py); cx.fillText(v.txt, px, py); }
    cx.globalAlpha = 1;
  }
  // O pato pede uns 20 quadros por segundo, e só com o mapa à vista. Em fazenda grande ou aparelho lento, menos:
  // desenhar ocupa no máximo um décimo do tempo.
  let aVista = true, ultimo = 0, custo = 0;
  new IntersectionObserver((l) => { aVista = l.at(-1).isIntersecting; }).observe(tela);
  (function volta() {
    const t0 = performance.now();
    if (sujo || voos.length || (nadando && aVista && t0 - ultimo >= Math.max(48, custo * 10))) { sujo = false; desenhar(); ultimo = t0; custo = performance.now() - t0; }
    requestAnimationFrame(volta);
  })();
  setInterval(() => { sujo = true; }, 2000);

  // ---- andar pelo mapa
  function prender() { // não deixa o terreno sumir da tela
    if (!e) return;
    const [cxm, cym] = [ox + 0, oy + (e.T - R.FAIXA) * ALT * z], mx = (e.T + R.FAIXA) * LARG * z, my = (e.T + R.FAIXA) * ALT * z;
    ox += Math.max(0, larg * 0.4 - (cxm + mx)) - Math.max(0, cxm - mx - larg * 0.6);
    oy += Math.max(0, alt * 0.4 - (cym + my)) - Math.max(0, cym - my - alt * 0.6);
    sujo = true;
  }
  function aproximar(k, px = larg / 2, py = alt / 2) { const n = Math.max(0.16, Math.min(1.7, z * k)); ox = px - (px - ox) * n / z; oy = py - (py - oy) * n / z; z = n; prender(); }
  function centrar(x, y, novo = z) { z = novo; const [a, b] = ponto(x, y); ox = larg / 2 - a * z; oy = alt / 2 - b * z; prender(); }
  /** Enquadra a sede (ou tudo, com `tudo`). */
  function enquadrar(tudo = false) { if (!e) return; const F = tudo ? R.FAIXA : 0, l = e.T + F; centrar((e.T - F) / 2, (e.T - F) / 2, Math.max(0.16, Math.min(1.1, tudo ? Math.min(larg / (l * 104), alt / (l * 54)) : Math.max(larg < 600 ? 0.42 : 0.5, Math.min(larg / (l * 100), alt / (l * 50)))))); }
  function medir() { const r = tela.getBoundingClientRect(); if (!r.width) return; const dx = r.width - larg, dy = r.height - alt; larg = r.width; alt = r.height; dpr = Math.min(2, devicePixelRatio || 1); tela.width = Math.round(larg * dpr); tela.height = Math.round(alt * dpr); if (centrado) { ox += dx / 2; oy += dy / 2; } sujo = true; }
  new ResizeObserver(() => { medir(); if (!centrado && e) { centrado = true; enquadrar(); } }).observe(tela);

  const dedos = new Map(); let andou = 0, pinca = 0;
  const local = (ev) => { const r = tela.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
  tela.addEventListener('pointerdown', (ev) => { if (ev.button) return; dedos.set(ev.pointerId, local(ev)); try { tela.setPointerCapture(ev.pointerId); } catch {} if (dedos.size === 1) andou = 0; else { andou = 99; pinca = 0; } });
  tela.addEventListener('pointermove', (ev) => {
    const p = local(ev), a = dedos.get(ev.pointerId);
    if (!a) { if (ev.pointerType === 'mouse' && e) aoMirar?.(alvoDoModo(...p)); return; }
    if (dedos.size === 1) { andou += Math.hypot(p[0] - a[0], p[1] - a[1]); if (andou > 7) { ox += p[0] - a[0]; oy += p[1] - a[1]; prender(); tela.classList.add('arrastando'); } }
    dedos.set(ev.pointerId, p);
    if (dedos.size === 2) { const [m, n] = [...dedos.values()], d = Math.hypot(m[0] - n[0], m[1] - n[1]); if (pinca) aproximar(d / pinca, (m[0] + n[0]) / 2, (m[1] + n[1]) / 2); pinca = d; }
  });
  const soltar = (ev) => {
    const p = dedos.get(ev.pointerId); dedos.delete(ev.pointerId); pinca = 0; if (!dedos.size) tela.classList.remove('arrastando');
    if (ev.type === 'pointerup' && p && andou <= 7 && !dedos.size && e) { cursor = null; aoTocar(alvoDoModo(...p)); }
  };
  tela.addEventListener('pointerup', soltar); tela.addEventListener('pointercancel', soltar);
  tela.addEventListener('wheel', (ev) => { if (!ev.ctrlKey && document.activeElement !== tela) return; ev.preventDefault(); aproximar(Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0016)), ...local(ev)); }, { passive: false });
  // teclado: setas andam de quadradinho em quadradinho, Enter toca
  tela.addEventListener('keydown', (ev) => {
    if (!e) return;
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
    if (d) { ev.preventDefault(); const l = e.lotes[0] || { x: 5, y: 5 }; cursor = cursor ? [Math.max(-R.FAIXA, Math.min(e.T - 1, cursor[0] + d[0])), Math.max(-R.FAIXA, Math.min(e.T - 1, cursor[1] + d[1]))] : [l.x, l.y]; const [a, b] = ponto(cursor[0] + 0.5, cursor[1] + 0.5), px = a * z + ox, py = b * z + oy; if (px < 50 || py < 50 || px > larg - 50 || py > alt - 50) centrar(...cursor); sujo = true; aoMirar?.(no(...cursor), true); } else if ((ev.key === 'Enter' || ev.key === ' ') && cursor) { ev.preventDefault(); aoTocar(no(...cursor)); } else if (ev.key === '+' || ev.key === '=') aproximar(1.25); else if (ev.key === '-') aproximar(0.8);
  });
  for (const n of ['focus', 'blur']) tela.addEventListener(n, () => { sujo = true; });
  const no = (x, y) => { const b = R.objetoEm(e, x, y); return { x, y, objeto: soChao ? null : b }; };
  let soChao = false; // pondo algo no mapa: vale o quadradinho, não o objeto da frente
  const alvoDoModo = (px, py) => { if (!soChao) return alvo(px, py); const [x, y] = quadradinho(...doDedo(px, py)); return { x, y, objeto: null }; };

  /** Onde o quadradinho aparece no desenho (os testes usam para saber onde tocar). */
  tela.naTela = (x, y) => { const [a, b] = ponto(x + 0.5, y + 0.5); return [a * z + ox, b * z + oy]; };

  tela.obraNaTela = (i) => { const [a, b] = ponto(...LUGAR[i]); return [a * z + ox, (b - 14) * z + oy]; };

  return {
    mostrar(estado, info) { const outro = !e || info.conta !== e.conta; e = { ...estado, conta: info.conta }; estacao = info.estacao; dias = info.dias; placas = info.placas || null; vila = info.vila || null; base = info.base; ordenados = null; if (outro) { cursor = null; if (larg) { centrado = true; enquadrar(); } } sujo = true; },
    fantasma(f) { fantasma = f; sujo = true; },
    soChao(v) { soChao = v; },
    voar(lista) { const t0 = performance.now(); voos.push(...lista.slice(0, 60).map(([x, y, n]) => ({ x, y, txt: '+' + n, t0 }))); },
    /** Leva a vista até a vila. */
    verVila() { centrar(RUA - 0.6, 0.2, Math.max(0.24, Math.min(0.75, larg / 1330, alt / 760))); },
    aproximar, enquadrar, centrar, lote, rendeu, passou,
  };
}
export { TINTAS };
