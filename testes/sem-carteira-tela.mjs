// "Começar sem carteira": cria carteira com 12 palavras, lembra de guardar, e não minera se o navegador
// não deixa guardar a chave. Servidor de verdade em API, site montado. Ver testes/rodar-sem-carteira.sh
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mnemonicToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
const API = process.env.API;
const b = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
let ok = 0; const erros = [];
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra !== undefined ? ' — ' + extra : '')); console.log('ok  ', nome); ok++; };
async function abrir(caminho, antes, vp = { width: 1280, height: 900 }) {
  const c = await b.newContext({ viewport: vp }); if (antes) await c.addInitScript(antes);
  const p = await c.newPage(); p.on('pageerror', (e) => erros.push(caminho + ': ' + e.message));
  await p.goto(API + caminho); return p;
}
let p = await abrir('/minerar');
await p.click('#m-sem-carteira'); await p.waitForSelector('#m-guardar:visible');
const g = await p.evaluate(() => ({ conta: localStorage.getItem('grao.conta'), c: JSON.parse(localStorage.getItem('grao.carteira')) }));
caso('cria carteira com 12 palavras que dão o mesmo endereço', g.c.frase.split(' ').length === 12 && mnemonicToAccount(g.c.frase).address.toLowerCase() === g.conta);
caso('pode minerar e mostra o lembrete da cópia', await p.isEnabled('#m-iniciar'));
await p.screenshot({ path: '/s/sem-carteira.png' });
await p.click('#m-iniciar'); await p.waitForFunction(() => /[1-9]/.test(document.getElementById('m-shares').textContent), null, { timeout: 60_000 });
caso('minera com a carteira nova', true);
await p.goto(API + '/carteira'); await p.click('#cw-ir-copia'); await p.check('#cw-sozinho'); await p.click('#cw-mostrar-copia');
caso('Minha carteira mostra as mesmas 12 palavras', (await p.locator('#cw-palavras li').allTextContents()).join(' ') === g.c.frase);
await p.evaluate((e) => localStorage.setItem('grao.carteira.copia', e), g.c.endereco);
await p.goto(API + '/minerar'); await p.waitForSelector('#m-com-conta:visible');
caso('depois de guardar, o lembrete some', !(await p.isVisible('#m-guardar')));

p = await abrir('/minerar', () => { Storage.prototype.setItem = () => { throw new Error('cheio'); }; });
await p.click('#m-sem-carteira');
caso('navegador que não guarda: avisa e não deixa minerar', /não deixa guardar/.test(await p.textContent('#m-sem-carteira-erro')) && (await p.isDisabled('#m-iniciar')), await p.textContent('#m-sem-carteira-erro'));
p = await abrir('/minerar', () => { Storage.prototype.setItem = () => {}; });
await p.click('#m-sem-carteira');
caso('navegador que finge guardar: também avisa', /não deixa guardar/.test(await p.textContent('#m-sem-carteira-erro')) && (await p.isDisabled('#m-iniciar')));

const PK = '0x' + '5'.repeat(64);
p = await abrir('/minerar', `localStorage.setItem('grao.identidade', '${PK}')`);
await p.click('#m-sem-carteira'); await p.waitForSelector('#m-com-conta:visible');
caso('identidade antiga continua a mesma, com o lembrete', (await p.evaluate(() => localStorage.getItem('grao.identidade'))) === PK && (await p.isVisible('#m-guardar')));

p = await abrir('/en/minerar', () => { if (!window.__liberado) { const s = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (window.__travar) throw new Error('x'); return s.call(this, k, v); }; } }, { width: 390, height: 844 });
await p.evaluate(() => { window.__travar = true; }); await p.click('#m-sem-carteira');
const en = await p.textContent('#m-sem-carteira-erro');
caso('inglês: o aviso sai em inglês', /Could not create/.test(en) && !/navegador/.test(en), en);
await p.evaluate(() => { window.__travar = false; }); await p.click('#m-sem-carteira'); await p.waitForSelector('#m-guardar:visible');
caso('inglês no celular: cria, limpa o aviso e nada passa da tela', (await p.textContent('#m-sem-carteira-erro')) === '' && (await p.evaluate(() => document.documentElement.scrollWidth)) <= 390);
await p.screenshot({ path: '/s/sem-carteira-celular.png', fullPage: false });
caso('nenhum erro de JavaScript', erros.length === 0, erros.join(' | '));
await b.close(); console.log(`\n${ok} casos ok`);
