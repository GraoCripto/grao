// Navegador de verdade contra o site no ar: minerar sem carteira + selo em outra origem + telas.
import { chromium } from 'playwright';
import http from 'node:http';
import assert from 'node:assert/strict';
const SITE = process.env.SITE || 'https://graocripto.com.br';
const SAIDA = '/w/testes/saida';
const api = (p) => fetch(SITE + p).then((r) => r.json());
const outro = http.createServer((_, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(`<!doctype html><meta charset="utf-8"><title>Outro site</title><body style="font-family:sans-serif;padding:24px"><h1>Um site parceiro qualquer</h1><script src="${SITE}/selo.js" async></script>`); }).listen(3041, '127.0.0.1');
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1200, height: 900 } });
const erros = [];
const pg = await ctx.newPage(); pg.on('pageerror', (e) => erros.push('minerar: ' + e.message));
await pg.goto(SITE + '/minerar'); await pg.click('#m-sem-carteira');
const conta = (await pg.textContent('#m-conta')).trim();
await pg.click('#m-iniciar');
const selo = await ctx.newPage(); selo.on('pageerror', (e) => erros.push('selo: ' + e.message));
await selo.goto('http://localhost:3041/');
await selo.locator('div >> css=.pilula').click(); await selo.locator('div >> css=.acao').click();
const contaSelo = await selo.evaluate(() => localStorage.getItem('grao.conta'));
await pg.waitForTimeout(100_000);
await pg.screenshot({ path: `${SAIDA}/real-minerar.png`, fullPage: true });
await selo.screenshot({ path: `${SAIDA}/real-selo.png` });
const a = await api(`/api/conta/${conta}`), s = await api(`/api/conta/${contaSelo}`);
console.log('navegador minerou', a.minerado, 'em', a.blocos, 'bloco(s) | selo minerou', s.minerado, 'em', s.blocos, 'bloco(s)');
assert.ok(BigInt(a.minerado) > 0n && BigInt(s.minerado) > 0n);
await pg.click('#m-iniciar'); await selo.locator('div >> css=.acao').click();
for (const [p, n] of [['/', 'real-inicio'], ['/transparencia', 'real-transparencia']]) { const t = await ctx.newPage(); t.on('pageerror', (e) => erros.push(n + ': ' + e.message)); await t.goto(SITE + p); await t.waitForTimeout(3000); await t.screenshot({ path: `${SAIDA}/${n}.png`, fullPage: true }); }
await b.close(); outro.close();
if (erros.length) { console.log('ERROS:', erros); process.exitCode = 1; } else console.log('nenhum erro de JavaScript');
