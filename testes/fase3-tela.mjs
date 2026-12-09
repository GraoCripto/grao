// Telas da fase 3 no navegador, contra um servidor de teste (cópia do banco, sem chave de publicação):
// /conferir, números e provas na transparência, /limitacoes, vínculo com número pela carteira, e o
// selo isolado num iframe dentro de outro site (o site hospedeiro não enxerga a chave).
//   SITE=http://127.0.0.1:3049 node testes/fase3-tela.mjs   (na imagem do Playwright)
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const SITE = process.env.SITE || 'http://127.0.0.1:3049';
const SAIDA = '/w/testes/saida/fase3';
fs.mkdirSync(SAIDA, { recursive: true });
const api = (p) => fetch(SITE + p).then((r) => r.json());
let ok = 0;
const caso = (nome) => { console.log('ok  ', nome); ok++; };

const outro = http.createServer((_, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Outro site</title></head>
<body style="font-family:sans-serif;padding:24px;background:#eef"><h1>Um site qualquer</h1><p>Com o selo do GRAO no canto.</p>
<script>localStorage.setItem('do-site', '1');</script><script src="${SITE}/selo.js" async></script></body></html>`);
}).listen(3052, '127.0.0.1');

const navegador = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
const ctx = await navegador.newContext({ viewport: { width: 1200, height: 900 } });
const erros = [];
ctx.on('page', (p) => p.on('pageerror', (e) => erros.push(`${p.url()}: ${e.message}`)));
const pg = await ctx.newPage();

// 1) /conferir: roda a conferência inteira no navegador (blocos do servidor de teste, eventos da Base)
await pg.goto(SITE + '/conferir');
await pg.click('#k-conferir');
await pg.waitForSelector('#k-resultado:not(.oculto)', { timeout: 240_000 });
const veredito = await pg.textContent('#k-veredito');
await pg.screenshot({ path: `${SAIDA}/conferir.png`, fullPage: true });
assert.match(veredito, /Tudo confere com o contrato/, veredito);
caso('/conferir: ' + veredito.split('\n')[0].trim().slice(0, 120));

// 2) transparência: números, registros e prova
await pg.goto(SITE + '/transparencia');
await pg.waitForFunction(() => document.getElementById('n-registrado').textContent !== '—' && document.querySelectorAll('#t-registros tr').length >= 2, null, { timeout: 30_000 });
const numeros = await pg.evaluate(() => Object.fromEntries(['n-minerado', 'n-registrado', 'n-sacado', 'n-circulacao', 'n-queimado', 'n-reciclado', 'n-caixa', 'n-recompensa'].map((i) => [i, document.getElementById(i).textContent])));
for (const [k, v] of Object.entries(numeros)) assert.notEqual(v, '—', `${k} vazio`);
const linhas = await pg.$$eval('#t-registros tr', (t) => t.map((r) => r.textContent));
assert.equal(linhas.length, 2);
const part = await pg.$$eval('#t-ranking tr td:last-child', (t) => t.map((x) => x.textContent));
assert.ok(part.every((p) => /%$/.test(p)), 'participação no ranking');
await pg.fill('#t-prova-end', '0x9593638af316a341e781c288c1edd9871d91c00a');
await pg.click('#t-prova-ver');
await pg.waitForFunction(() => /raiz 0x/.test(document.getElementById('t-prova').textContent), null, { timeout: 10_000 });
await pg.screenshot({ path: `${SAIDA}/transparencia.png`, fullPage: true });
caso(`transparência: registrado ${numeros['n-registrado']}, sacado ${numeros['n-sacado']}, ${linhas.length} registros com link, participação e prova de saque`);

// 3) limitações
await pg.goto(SITE + '/limitacoes');
assert.equal(await pg.locator('h3').count(), 9);
caso('/limitacoes: 8 limitações e o que o contrato garante');

// 4) carteira: vínculo com número a partir da identidade do navegador
// gera a identidade pela própria página de minerar (botão "Começar sem carteira" cria e salva)
await pg.goto(SITE + '/minerar');
let minha = await pg.evaluate(() => localStorage.getItem('grao.conta'));
if (!minha) {
  const botao = pg.locator('text=Começar sem carteira').first();
  await botao.click();
  await pg.waitForFunction(() => localStorage.getItem('grao.conta'), null, { timeout: 10_000 });
  minha = await pg.evaluate(() => localStorage.getItem('grao.conta'));
  await pg.locator('text=Parar').first().click().catch(() => {});
}
// para aparecer a opção de ligar, a identidade precisa existir no servidor: grava o vínculo nº 1 pela carteira
await pg.goto(SITE + '/carteira');
await pg.fill('#c-endereco', minha);
await pg.click('#c-consultar');
await pg.waitForSelector('#c-vincular:not(.oculto)', { timeout: 10_000 });
await pg.fill('#c-destino', '0x4000000000000000000000000000000000000004');
await pg.click('#c-vincular-botao');
await pg.waitForFunction(() => /Pronto/.test(document.getElementById('c-vincular-status').textContent), null, { timeout: 15_000 });
const v = await api(`/api/vinculo/${minha}`);
assert.equal(v.ordem, 1); assert.equal(v.destino, '0x4000000000000000000000000000000000000004');
caso(`carteira: vínculo nº ${v.ordem} da identidade ${minha.slice(0, 10)}… gravado com número`);

// 5) selo isolado: o site de fora não vê a chave; o selo minera e liga a uma carteira de dentro do iframe
const ctxLimpo = await navegador.newContext({ viewport: { width: 1200, height: 900 } }); // sem a identidade do caso da carteira
ctxLimpo.on('page', (p) => p.on('pageerror', (e) => erros.push(`${p.url()}: ${e.message}`)));
const fora = await ctxLimpo.newPage();
await fora.goto('http://127.0.0.1:3052/');
const quadro = await (await fora.waitForSelector('iframe[title="Minerar GRAO"]')).contentFrame();
await quadro.click('.pilula');
await quadro.click('.acao');
await quadro.waitForFunction(() => /Minerando/.test(document.querySelector('.estado').textContent), null, { timeout: 20_000 });
const tamanho = await fora.$eval('iframe[title="Minerar GRAO"]', (f) => [f.offsetWidth, f.offsetHeight]);
assert.ok(tamanho[0] >= 280 && tamanho[1] >= 200, `o iframe deveria crescer com o painel aberto (${tamanho})`);
const chavesDoSite = await fora.evaluate(() => Object.keys(localStorage));
assert.deepEqual(chavesDoSite, ['do-site'], 'o site de fora não pode ter a chave do Grão');
const doSelo = await quadro.evaluate(() => [localStorage.getItem('grao.conta'), Boolean(localStorage.getItem('grao.identidade'))]);
assert.ok(doSelo[0] && doSelo[1]);
let acessoNegado = false;
try { await fora.evaluate(() => document.querySelector('iframe').contentWindow.localStorage.length); } catch { acessoNegado = true; }
assert.ok(acessoNegado, 'o site de fora não pode ler o armazenamento do iframe');
await fora.waitForTimeout(65_000); // um minuto minerando: vira bloco e o aviso de ligar aparece
await quadro.evaluate(() => document.querySelector('.pilula').click());
await quadro.evaluate(() => document.querySelector('.pilula').click());
await quadro.waitForSelector('.alerta:not([hidden])', { timeout: 40_000 });
await fora.screenshot({ path: `${SAIDA}/selo-outro-site.png` });
await quadro.fill('.destino', '0x4000000000000000000000000000000000000004');
await quadro.click('.ligar');
await quadro.waitForFunction(() => /Pronto/.test(document.querySelector('.ligar-status').textContent), null, { timeout: 15_000 });
await quadro.click('.acao'); // parar
const vs = await api(`/api/vinculo/${doSelo[0]}`);
assert.equal(vs.ordem, 1);
caso(`selo em outro site: chave só dentro do iframe do Grão (site vê só ${JSON.stringify(chavesDoSite)}), minerou, avisou e ligou (vínculo nº ${vs.ordem})`);

assert.deepEqual(erros, [], 'erros de JavaScript nas páginas: ' + erros.join(' | '));
console.log(`\n${ok} casos ok ✓ (capturas em testes/saida/fase3)`);
await navegador.close(); outro.close();
process.exit(0);
