import { chromium } from 'playwright';
const b = await chromium.launch();
for (const [n, vp] of [['desktop', { width: 1280, height: 1000 }], ['celular', { width: 390, height: 844 }]]) {
  const ctx = await b.newContext({ viewport: vp });
  await ctx.addInitScript(() => localStorage.setItem('grao.conta', '0xfc820db724b12264a928030b472687f9326b8ceb'));
  const p = await ctx.newPage(); const erros = []; p.on('pageerror', (e) => erros.push(e.message));
  await p.goto('https://graocripto.com.br/minerar'); await p.waitForTimeout(3500);
  await p.locator('#m-hora-ganho').scrollIntoViewIfNeeded();
  await p.screenshot({ path: `/w/testes/saida/minerar-dados-${n}.png`, fullPage: n === 'celular' });
  console.log(n, 'linhas:', await p.locator('#m-ultimos tr').count(), '| rolagem lateral da página:', await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), '| erros:', erros.length);
  await ctx.close();
}
await b.close();
