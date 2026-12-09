// Telas do contrato v4 (fila) no navegador, contra o servidor de ensaio na Base Sepolia (nada envia transação):
// carteira (registro em vigor + proposta esperando), transparência, blocos, /conferir e o saque de
// emergência com o arquivo do registro em vigor e com um antigo.
//   SITE=http://127.0.0.1:3071 REGISTROS=/w/ensaio-v4/dados/registros node testes/ensaio-telas.mjs  (imagem do Playwright)
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const SITE = process.env.SITE || 'http://127.0.0.1:3071', REG = process.env.REGISTROS;
const b = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
const ctx = await b.newContext({ timezoneId: 'America/Sao_Paulo', locale: 'pt-BR' });
const pg = await ctx.newPage();
const erros = []; pg.on('pageerror', (e) => erros.push(e.message));
let ok = 0;
const caso = (n, t = '') => { console.log('ok  ', n, t ? '→ ' + t.replace(/\s+/g, ' ').trim().slice(0, 220) : ''); ok++; };
const estado = await fetch(SITE + '/api/estado').then((r) => r.json());
const texto = (sel) => pg.textContent(sel);

// carteira: minerador 0x2222 ainda não sacou
await pg.goto(SITE + '/carteira');
await pg.fill('#c-endereco', '0x2222222222222222222222222222222222222222');
await pg.click('#c-consultar');
await pg.waitForSelector('#c-resultado:not(.oculto)', { timeout: 30_000 });
await pg.waitForFunction(() => /Registro em vigor|primeiro registro/.test(document.getElementById('c-epoca').textContent), null, { timeout: 30_000 });
const num = async (id) => (await texto('#' + id)).trim();
const cartoes = { minerados: await num('c-minerado'), pendentes: await num('c-pendente'), disponiveis: await num('c-disponivel'), sacados: await num('c-sacado') };
for (const [k, v] of Object.entries(cartoes)) assert.match(v, /^[\d.,—]+$/, `${k}: ${v}`);
const quando = await num('c-pendente-quando');
if (estado.propostas?.length) assert.match(quando, /liberam em|próximo registro/, quando);
caso('carteira: minerados / pendentes / disponíveis / já sacados', `${JSON.stringify(cartoes)} · ${quando} · ${await texto('#c-epoca')}`);

// transparência
await pg.goto(SITE + '/transparencia');
await pg.waitForFunction(() => /em vigor desde/.test(document.body.innerText), null, { timeout: 30_000 });
const tr = (await pg.innerText('body')).split('\n').filter((l) => /em vigor desde|proposto|confirma em/i.test(l)).slice(0, 3).join(' | ');
caso('transparência', tr);

// blocos
await pg.goto(SITE + '/blocos');
await pg.waitForLoadState('networkidle');
caso('blocos carregou', (await pg.innerText('body')).split('\n').filter((l) => /vale em|registro/i.test(l)).slice(0, 2).join(' | '));

// /conferir no navegador
await pg.goto(SITE + '/conferir');
await pg.click('#k-conferir');
await pg.waitForSelector('#k-resultado:not(.oculto)', { timeout: 240_000 });
const v = await texto('#k-veredito');
assert.match(v, /Tudo confere com o contrato/, v);
caso('/conferir no navegador', v);

// saque de emergência
await pg.goto(SITE + '/saque-emergencia');
const carregar = async (arq) => {
  await pg.setInputFiles('#arquivo', arq);
  await pg.waitForFunction((n) => document.getElementById('s-arquivo').textContent.includes(n) && /Confere com o contrato|Atenção|Não consegui/.test(document.getElementById('s-rede').textContent), arq.split('/').pop(), { timeout: 30_000 });
  return texto('#s-rede');
};
let r = await carregar(`${REG}/ultimo.json`);
assert.match(r, /Confere com o contrato/, r);
caso('emergência: arquivo do registro em vigor confere', r);
await pg.fill('#conta', '0x2222222222222222222222222222222222222222'); await pg.click('#gerar');
await pg.waitForFunction(() => /Direito total|não está/.test(document.getElementById('s-conta').textContent), null, { timeout: 30_000 });
caso('emergência: gera a prova de saque', await texto('#s-conta'));
r = await carregar(`${REG}/1.json`);
assert.match(r, /Atenção/, r);
caso('emergência: arquivo de registro antigo é apontado', r);

assert.deepEqual(erros, [], erros.join(' | '));
console.log(`\n${ok} telas ok ✓ (nenhum erro de página; nenhuma transação enviada)`);
await b.close();
