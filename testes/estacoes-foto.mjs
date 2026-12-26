// Foto do mapa da Fazenda nas quatro estações (só para olhar o desenho).
import fs from 'node:fs';
import { chromium } from 'playwright';
import { ESTACOES, COISAS } from '../comum/fazenda.js';
const js = fs.readFileSync(process.env.PACOTE, 'utf8');
const lotes = []; for (let y = 6; y < 10; y++) for (let x = 5; x < 10; x++) lotes.push({ x, y, c: ['0.0.0.0', '9.3.4.3', '5.0.3.1', '10.2.1.0'][(x + y) % 4], total: 100, falta: [0, 0, 40, 80][(x * y) % 4], agua: x === 5 ? 999 : 0 });
const f = (est, i) => ({ T: 14, zonas: [['pomar'], ['rio'], ['morro'], ['pomar', 'rio', 'morro']][i], casa: { x: 1, y: 1, nivel: i + 2, parede: i, telhado: i, porta: i }, lotes, coisas: [{ id: est, x: 11, y: 5 }, { id: 'lago', x: 1, y: 10 }, { id: 'arvore', x: 11, y: 1 }, { id: 'vaca', x: 7, y: 3, falta: 0 }] });
const b = await chromium.launch({ args: ['--disable-dev-shm-usage'] }), p = await b.newPage({ viewport: { width: 1320, height: 900 } });
p.on('pageerror', (e) => console.log('ERRO', e.message));
await p.setContent(`<body style="margin:0;display:grid;grid-template-columns:1fr 1fr;gap:8px">${ESTACOES.map((_, i) => `<canvas id="c${i}" style="width:100%;height:440px"></canvas>`).join('')}`);
await p.addScriptTag({ content: js });
await p.evaluate((l) => l.forEach(([est, estado], i) => { (window.mapas ||= [])[i] = M.criarMapa(document.getElementById('c' + i), { aoTocar() {} }); mapas[i].mostrar(estado, { conta: 'x', estacao: est, dias: 100, placas: { morro: ['Morro', 'abre com 80 sacas'], rio: ['Beira do rio', 'abre com 120 sacas'], pomar: ['Pomar', 'abre com 60 sacas'] }, vila: { obras: [2, 0, 7, 11][i], batida: false, parte: [0.6, 0.3, 0.7, 0.5][i], letreiro: ['Vila: a obra', '36 de 60 sacas'] }, base: performance.now() }); }), ESTACOES.map((e, i) => [e.id, f(e.enfeite, i)]));
await p.waitForTimeout(2000); await p.screenshot({ path: '/s/estacoes.png' });
await p.evaluate(() => { for (let i = 0; i < 4; i++) mapas[i].enquadrar(true); }); await p.waitForTimeout(500); await p.screenshot({ path: '/s/estacoes-toda.png' });
await p.evaluate(() => mapas.forEach((m) => m.verVila())); await p.waitForTimeout(900); await p.screenshot({ path: '/s/vila.png' }); await b.close();
