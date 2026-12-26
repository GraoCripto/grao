// Foto de todos os desenhos do mapa (só para olhar).
import { chromium } from 'playwright';
import { svgDe } from '../site-src/js/fazenda-sprites.js';
import { COISAS } from '../comum/fazenda.js';
const l = [1, 2, 3, 4, 5].map((n) => `casa:${n}:0:0:0`).concat(['casa:4:4:2:4', 'casa:5:6:6:6', 'casa:2:3:3:3', ...Object.keys(COISAS).filter((x) => x !== 'arvoremina'), 'mina:0', 'mina:1', 'mina:40', 'mina:400', 'terra:0', 'terra:1', 'pe:9.3.4.3:4', 'mato', 'placa']);
const b = await chromium.launch({ args: ['--disable-dev-shm-usage'] }), p = await b.newPage({ viewport: { width: 1500, height: 1300 } });
await p.setContent(`<style>body{margin:0;background:#8ccb4a;display:flex;flex-wrap:wrap;gap:6px;font:12px sans-serif}.c svg{width:auto;height:auto;max-width:360px}</style>${l.map((k) => `<div class="c">${svgDe(k)}<br>${k}</div>`).join('')}`);
await p.screenshot({ path: '/s/sprites.png', fullPage: true }); await b.close();
