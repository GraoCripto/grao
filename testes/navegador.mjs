// Teste de ponta a ponta no navegador: minerar sem carteira, selo em outro site,
// ligar a uma carteira, esperar o registro no contrato e sacar pela "carteira" (anvil).
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const SITE = 'http://127.0.0.1:3040';
const RPC = 'http://127.0.0.1:8545';
const DESTINO = '0x90f79bf6eb2c4f870365e785982e1f101e93b906'; // conta 3 do anvil (destrancada)
const SAIDA = '/w/testes/saida';
fs.mkdirSync(SAIDA, { recursive: true });
const dormir = (s) => new Promise((r) => setTimeout(r, s * 1000));
const log = (...a) => console.log(new Date().toLocaleTimeString('pt-BR'), ...a);
const api = (p) => fetch(SITE + p).then((r) => r.json());

// "outro site" (outra origem) com o selo
const outro = http.createServer((_, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Cifrix (teste)</title></head>
<body style="font-family:sans-serif;padding:24px;max-width:700px"><h1>Resultado das eleições</h1><p>Um site qualquer, em outra origem, com o selo do GRAO no canto.</p>
<script src="${SITE}/selo.js" async></script></body></html>`);
}).listen(3041, '127.0.0.1');

const navegador = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
const ctx = await navegador.newContext({ viewport: { width: 1200, height: 900 } });
const erros = [];
ctx.on('page', (p) => p.on('pageerror', (e) => erros.push(`${p.url()}: ${e.message}`)));

// ---------------------------------------------------------- 1. minerar sem carteira
const pg = await ctx.newPage();
pg.on('pageerror', (e) => erros.push(`minerar: ${e.message}`));
await pg.goto(SITE + '/minerar');
await pg.click('#m-sem-carteira');
const identidade = (await pg.textContent('#m-conta')).trim();
assert.match(identidade, /^0x[0-9a-f]{40}$/);
log('identidade criada no navegador:', identidade);
await pg.click('#m-iniciar');

// ---------------------------------------------------------- 2. selo em outro site
const selo = await ctx.newPage();
await selo.goto('http://localhost:3041/');
await selo.locator('div >> css=.pilula').click();
await selo.locator('div >> css=.acao').click();
const contaSelo = await selo.evaluate(() => localStorage.getItem('grao.conta'));
log('selo minerando para:', contaSelo);
await dormir(4);
await selo.screenshot({ path: `${SAIDA}/selo-outro-site.png` });

await dormir(100);
const sharesTela = await pg.textContent('#m-shares');
const minerado = await pg.textContent('#m-minerado');
log('página de minerar → status:', await pg.textContent('#m-status'), '| velocidade', await pg.textContent('#m-taxa'), '| minerado', minerado);
await pg.screenshot({ path: `${SAIDA}/minerar.png`, fullPage: true });
const ci = await api(`/api/conta/${identidade}`);
assert.ok(BigInt(ci.minerado) > 0n, 'a identidade do navegador precisa ter minerado');
const cs = await api(`/api/conta/${contaSelo}`);
assert.ok(BigInt(cs.minerado) > 0n, 'o selo em outro site precisa ter minerado');
log('servidor confirma: navegador', ci.minerado, '| selo', cs.minerado);
await selo.locator('div >> css=.acao').click(); // para o selo
await selo.screenshot({ path: `${SAIDA}/selo-painel.png` });

// ---------------------------------------------------------- 3. ligar a uma carteira
await pg.click('#m-iniciar'); // para de minerar
await dormir(2);
await pg.goto(SITE + '/carteira');
await pg.waitForSelector('#c-resultado:not(.oculto)');
await pg.fill('#c-destino', DESTINO);
await pg.click('#c-vincular-botao');
await pg.waitForFunction(() => /Pronto/.test(document.getElementById('c-vincular-status').textContent), null, { timeout: 15000 });
log('vínculo:', await pg.textContent('#c-vincular-status'));
const ligado = await api(`/api/conta/${identidade}`);
assert.equal(ligado.destino, DESTINO.toLowerCase());

// ---------------------------------------------------------- 4. esperar o registro no contrato
const epocaAntes = (await api('/api/estado')).epoca?.numero || 0;
log('esperando a próxima publicação no contrato (época >', epocaAntes, ')');
for (let i = 0; i < 60; i++) {
  const e = await api('/api/estado');
  const p = await api(`/api/prova/${DESTINO.toLowerCase()}`);
  if (e.epoca && e.epoca.numero > epocaAntes && p.prova) break;
  await dormir(5);
}
const prova = await api(`/api/prova/${DESTINO.toLowerCase()}`);
assert.ok(prova.prova, 'precisa existir prova para o destino');
log('registrado no contrato para o destino:', prova.total);

// ---------------------------------------------------------- 5. sacar pela "carteira" (provedor que fala com o anvil)
const pgC = await ctx.newPage();
pgC.on('pageerror', (e) => erros.push(`carteira: ${e.message}`));
await pgC.addInitScript(({ rpc, conta }) => {
  let id = 0;
  window.ethereum = {
    isMetaMask: true,
    async request({ method, params }) {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [conta];
      if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') return null; // já está na rede certa
      if (method === 'wallet_watchAsset') return true;
      const r = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params: params || [] }) }).then((x) => x.json());
      if (r.error) { const e = new Error(r.error.message); e.code = r.error.code; throw e; }
      return r.result;
    },
    on() {}, removeListener() {},
  };
}, { rpc: RPC, conta: DESTINO.toLowerCase() });
await pgC.goto(SITE + '/carteira');
await pgC.waitForSelector('#c-resultado:not(.oculto)');
await pgC.click('#c-conectar');
await pgC.waitForSelector('#c-sacar:not(.oculto)', { timeout: 20000 });
log('botão:', await pgC.textContent('#c-sacar'));
await pgC.click('#c-sacar');
await pgC.waitForFunction(() => /Saque feito/.test(document.getElementById('c-saque-status').textContent), null, { timeout: 30000 });
log('saque:', await pgC.textContent('#c-saque-status'));
await pgC.screenshot({ path: `${SAIDA}/carteira-saque.png`, fullPage: true });

// ---------------------------------------------------------- 6. telas públicas
for (const [p, n] of [['/', 'inicio'], ['/transparencia', 'transparencia'], ['/como-funciona', 'como-funciona']]) {
  const t = await ctx.newPage();
  await t.goto(SITE + p);
  await dormir(3);
  await t.screenshot({ path: `${SAIDA}/${n}.png`, fullPage: true });
  await t.close();
}
const cel = await navegador.newContext({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148', isMobile: true });
const pm = await cel.newPage();
await pm.goto(SITE + '/minerar');
await pm.screenshot({ path: `${SAIDA}/celular-minerar.png`, fullPage: true });
const larguraExtra = await pm.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
assert.ok(larguraExtra <= 0, 'no celular não pode ter rolagem lateral');

await navegador.close();
outro.close();
if (erros.length) { console.log('ERROS DE PÁGINA:\n' + erros.join('\n')); process.exitCode = 1; }
else log('nenhum erro de JavaScript nas páginas');
fs.writeFileSync(`${SAIDA}/contas.json`, JSON.stringify({ identidade, contaSelo, destino: DESTINO }, null, 2));
