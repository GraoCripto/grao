// Página Saldos a sacar (/a-sacar), com uma cópia do banco e sem rede: somas, filtros, busca, celular e inglês.
import { chromium } from 'playwright';
const SITE = process.env.SITE;
let falhas = 0;
const caso = (n, ok, x = '') => { if (!ok) falhas++; console.log(ok ? 'ok    ' : 'FALHOU', n, ok ? '' : x); };
const r = await (await fetch(SITE + '/api/a-sacar')).json();
const s = (k) => r.lista.reduce((a, l) => a + BigInt(l[k]), 0n).toString();
caso('soma das carteiras = total', s('falta') === r.total); caso('soma do pronto', s('pronto') === r.pronto);
caso('pronto + esperando = total', BigInt(r.pronto) + BigInt(r.esperando) === BigInt(r.total));
caso('nenhum valor negativo', r.lista.every((l) => BigInt(l.falta) > 0n && BigInt(l.pronto) >= 0n && BigInt(l.esperando) >= 0n));
caso('do maior para o menor', r.lista.every((l, i, a) => !i || BigInt(a[i - 1].falta) >= BigInt(l.falta)));
if (process.env.ESPERADO) caso('igual à conta feita por fora', r.total === process.env.ESPERADO, `${r.total} × ${process.env.ESPERADO}`);
console.log('total', r.total / 1e18, 'pronto', r.pronto / 1e18, 'carteiras', r.carteiras);
const b = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
for (const [nome, pref, w, escuro] of [['pc', '', 1280, false], ['tablet', '', 768, false], ['cel', '', 360, false], ['cel-escuro', '', 390, true], ['en', '/en', 1280, false], ['en-cel', '/en', 390, false]]) {
  const p = await b.newPage({ viewport: { width: w, height: 850 }, colorScheme: escuro ? 'dark' : 'light' });
  const erros = []; p.on('pageerror', (e) => erros.push(e.message)); p.on('console', (m) => /Content Security|Refused/i.test(m.text()) && erros.push(m.text()));
  await p.goto(SITE + pref + '/transparencia');
  await p.click('.t-ver'); await p.waitForSelector('#s-lista .rk-nome');
  caso(`${nome}: o link da Transparência abre a página`, p.url().endsWith(pref + '/a-sacar'), p.url());
  caso(`${nome}: 20 por página`, await p.locator('#s-lista tr').count() === Math.min(20, r.carteiras));
  caso(`${nome}: nada passa da largura`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  caso(`${nome}: mostra o pronto`, await p.locator('.as-pronto').first().isVisible());
  caso(`${nome}: tabela inteira à vista`, await p.evaluate(() => { const t = document.querySelector('.tabela-rola'); return t.scrollWidth <= t.clientWidth + 1; }));
  await p.screenshot({ path: `/s/asacar-${nome}.png`, fullPage: true });
  await p.fill('#s-busca', r.lista[0].conta); caso(`${nome}: busca acha uma`, await p.locator('#s-lista .rk-nome').count() === 1);
  await p.fill('#s-busca', 'zzzz'); caso(`${nome}: busca sem resultado avisa`, await p.locator('#s-lista .rk-nome').count() === 0);
  await p.fill('#s-busca', ''); await p.click('[data-f=parados]'); caso(`${nome}: filtro de paradas`, !(await p.locator('#s-lista .rk-minerando').count()));
  await p.click('[data-f=todos]');
  if (r.carteiras > 20) { await p.click('#s-proxima'); caso(`${nome}: segunda página`, (await p.textContent('#s-lista .rk-pos')) === '21'); }
  caso(`${nome}: sem erros`, !erros.length, erros.join('|'));
  await p.close();
}
// servidor fora: aviso em vez de página quebrada
const p = await b.newPage(); await p.route('**/api/a-sacar', (x) => x.fulfill({ status: 500, body: '{}' })); await p.goto(SITE + '/a-sacar');
await p.waitForSelector('#s-erro:not([hidden])', { timeout: 15000 }).then(() => caso('servidor com erro: avisa', true), () => caso('servidor com erro: avisa', false));
await b.close(); console.log(falhas ? `${falhas} falha(s)` : 'tudo certo'); process.exit(falhas ? 1 : 0);
