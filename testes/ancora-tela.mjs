// Explorador: abre um bloco e clica em "Conferir a âncora na blockchain" (lê o evento pela RPC pública).
import { chromium } from 'playwright';
const SITE = process.env.SITE;
const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage();
const erros = []; p.on('pageerror', (e) => erros.push(e.message));
for (const n of process.argv.slice(2)) {
  await p.goto(`${SITE}/blocos?bloco=${n}`);
  await p.waitForSelector('.caixa-ancora button', { timeout: 20000 });
  console.log(`bloco ${n}:`, (await p.textContent('.caixa-ancora p')).trim().slice(0, 110));
  await p.click('.caixa-ancora button');
  await p.waitForFunction(() => /Confere|Não confere|Não foi possível/.test(document.querySelector('.caixa-ancora .resultado-conferencia').textContent), null, { timeout: 30000 });
  console.log('   →', await p.textContent('.caixa-ancora .resultado-conferencia'));
}
await p.screenshot({ path: '/w/testes/saida/ancora-celular.png', fullPage: true });
console.log(erros.length ? 'ERROS JS: ' + erros.join(' | ') : 'sem erros de JavaScript');
await b.close();
