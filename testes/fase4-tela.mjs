// Telas da fase 4 no navegador, contra um servidor de teste (cópia do banco, sem chave de publicação):
//  - o minerador do navegador usa o `t` que o servidor dá (GET /api/estado?conta=…) em cada minuto;
//  - a página do bloco confere as shares de cada minerador no próprio navegador;
//  - /conferir confere o trabalho share por share.
//   SITE=http://127.0.0.1:3049 node testes/fase4-tela.mjs   (na imagem do Playwright)
import { chromium } from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const SITE = process.env.SITE || 'http://127.0.0.1:3049';
const SAIDA = '/w/testes/saida/fase4';
fs.mkdirSync(SAIDA, { recursive: true });
const api = (p) => fetch(SITE + p).then((r) => r.json());
let ok = 0;
const caso = (nome) => { console.log('ok  ', nome); ok++; };

const navegador = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
const ctx = await navegador.newContext({ viewport: { width: 1200, height: 900 } });
const erros = [];
ctx.on('page', (p) => p.on('pageerror', (e) => erros.push(`${p.url()}: ${e.message}`)));
const pg = await ctx.newPage();

// 1) minerar no navegador: cada lote de shares declara o `t` que o servidor deu para o minuto
const lotes = [];
pg.on('request', (r) => { if (r.url().endsWith('/api/shares') && r.method() === 'POST') lotes.push(JSON.parse(r.postData())); });
const tPedidos = new Map();
pg.on('response', async (r) => {
  if (!r.url().includes('/api/estado?conta=')) return;
  const j = await r.json().catch(() => null);
  if (j && Number.isInteger(j.t)) tPedidos.set(j.minuto, j.t);
});
await pg.goto(SITE + '/minerar');
await pg.locator('text=Começar sem carteira').first().click();
await pg.waitForFunction(() => localStorage.getItem('grao.conta'), null, { timeout: 10_000 });
const conta = await pg.evaluate(() => localStorage.getItem('grao.conta'));
await pg.click('#m-iniciar');
const blocoAntes = (await api('/api/estado')).blocos;
// três minutos: o endereço começa sem histórico (t mínimo) e o servidor sobe o `t` pelo ritmo
await pg.waitForTimeout(185_000);
await pg.click('#m-iniciar'); // parar
await pg.waitForTimeout(75_000); // o último minuto fecha
assert.ok(lotes.length > 0, 'o navegador não mandou shares');
for (const l of lotes) assert.equal(l.t, tPedidos.get(l.minuto), `lote do minuto ${l.minuto} com t=${l.t}, servidor deu ${tPedidos.get(l.minuto)}`);
const ts = [...new Set(lotes.map((l) => l.t))];
caso(`navegador minerou com o t do servidor em ${new Set(lotes.map((l) => l.minuto)).size} minutos (t usados: ${ts.join(', ')})`);

// 2) página do bloco: confere hash + shares no navegador
const est = await api('/api/estado');
let bloco = null;
for (let n = est.blocos; n > blocoAntes; n--) {
  const b = await api(`/api/bloco/${n}`);
  if ((b.trabalho || []).some((t) => t.conta === conta)) { bloco = n; break; }
}
assert.ok(bloco, 'nenhum bloco com o trabalho do navegador');
await pg.goto(`${SITE}/blocos?bloco=${bloco}`);
await pg.getByRole('button', { name: 'Conferir este hash' }).click();
await pg.waitForFunction(() => /Confere|Não/.test(document.querySelector('.resultado-conferencia')?.textContent || ''), null, { timeout: 30_000 });
const resultado = await pg.textContent('.resultado-conferencia');
await pg.screenshot({ path: `${SAIDA}/bloco.png`, fullPage: true });
assert.match(resultado, /shares também conferem/, resultado);
caso(`bloco #${bloco}: ${resultado.trim()}`);

// 3) /conferir: trabalho conferido share por share
await pg.goto(SITE + '/conferir');
await pg.click('#k-conferir');
await pg.waitForSelector('#k-resultado:not(.oculto)', { timeout: 300_000 });
const texto = await pg.textContent('#k-resultado');
await pg.screenshot({ path: `${SAIDA}/conferir.png`, fullPage: true });
assert.match(texto, /Tudo confere com o contrato/, texto.slice(0, 400));
const m = texto.match(/trabalho conferido share por share em ([\d.]+)/);
assert.ok(m && Number(m[1].replace(/\./g, '')) >= 3, texto.slice(0, 400));
caso(`/conferir: tudo confere, trabalho conferido share por share em ${m[1]} blocos`);

assert.deepEqual(erros, [], 'erros de JavaScript nas páginas: ' + erros.join(' | '));
console.log(`\n${ok} casos ok ✓ (capturas em testes/saida/fase4)`);
await navegador.close();
process.exit(0);
