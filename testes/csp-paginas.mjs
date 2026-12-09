// Todas as páginas com a trava de segurança (CSP): nenhuma recusa de script, estilo, fonte ou conexão.
import { chromium } from 'playwright';
const SITE = process.env.SITE;
const paginas = process.env.PAGINAS.split(' ');
const b = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
let falhas = 0;
for (const pg of paginas) {
  const p = await b.newPage();
  const erros = [];
  p.on('console', (m) => { if (/Content Security Policy|Refused/i.test(m.text())) erros.push(m.text()); });
  p.on('pageerror', (e) => erros.push('erro JS: ' + e.message));
  await p.goto(SITE + pg, { waitUntil: 'networkidle' }).catch((e) => erros.push(e.message));
  if (pg.endsWith('menu')) { await p.setViewportSize({ width: 390, height: 800 }); }
  const temCsp = await p.evaluate(() => !!document.querySelector('meta[http-equiv="Content-Security-Policy"]'));
  if (erros.length || !temCsp) { falhas++; console.log('FALHOU', pg, temCsp ? '' : '(sem CSP)', erros.slice(0, 3).join(' | ')); } else console.log('ok  ', pg);
  await p.close();
}
// botão Menu no celular (era onclick embutido; agora vem do script com hash)
const p = await b.newPage({ viewport: { width: 390, height: 800 } });
await p.goto(SITE + '/');
await p.click('.menu-botao');
const aberto = await p.evaluate(() => document.getElementById('menu').classList.contains('aberto'));
console.log(aberto ? 'ok   botão Menu abre no celular' : 'FALHOU botão Menu'); if (!aberto) falhas++;
await b.close();
console.log(falhas ? `${falhas} falha(s)` : 'todas as páginas ok com a CSP');
process.exit(falhas ? 1 : 0);
