// A CSP barra script injetado (embutido ou de fora) e deixa o trabalhador da mineração rodar.
import { chromium } from 'playwright';
const b = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
const p = await b.newPage();
await p.goto(process.env.SITE + '/carteira', { waitUntil: 'networkidle' });
const r = await p.evaluate(async () => {
  window.__rodou = false;
  const s = document.createElement('script'); s.textContent = 'window.__rodou = true'; document.body.append(s);
  const s2 = document.createElement('script'); s2.src = 'https://cdn.jsdelivr.net/npm/viem@2.31.0/package.json'; let fora = 'carregou';
  await new Promise((ok) => { s2.onerror = () => { fora = 'barrado'; ok(); }; s2.onload = ok; document.body.append(s2); setTimeout(ok, 3000); });
  const w = await new Promise((ok) => { try { const w = new Worker('/js/trabalhador.js'); w.onerror = () => ok('erro'); setTimeout(() => { w.terminate(); ok('ok'); }, 1000); } catch (e) { ok('erro ' + e.message); } });
  return { embutido: window.__rodou, fora, worker: w };
});
console.log(JSON.stringify(r));
console.log(!r.embutido && r.fora === 'barrado' && r.worker === 'ok' ? 'ok   CSP barra script injetado e deixa o trabalhador' : 'FALHOU');
await b.close();
