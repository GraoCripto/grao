// Explorador: clica em "Conferir este hash" (recalcula no navegador com o ganho devolvido pela API).
import { chromium } from 'playwright';
const SITE = process.env.SITE || 'https://graocripto.com.br';
const b = await chromium.launch(); const p = await b.newPage(); const erros = [];
p.on('pageerror', (e) => erros.push(e.message));
for (const n of process.argv.slice(2)) {
  await p.goto(`${SITE}/blocos?bloco=${n}`);
  await p.waitForSelector('#b-detalhe:not(.oculto) h2');
  await p.getByRole('button', { name: 'Conferir este hash' }).click();
  await p.waitForFunction(() => /Confere|Não confere|Não foi possível/.test(document.querySelector('#b-detalhe .resultado-conferencia').textContent));
  console.log(`bloco ${n}:`, await p.textContent('#b-detalhe .resultado-conferencia'));
}
console.log(erros.length ? 'ERROS JS: ' + erros.join(' | ') : 'sem erros de JavaScript');
await b.close();
