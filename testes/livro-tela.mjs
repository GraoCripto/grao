// Tela do Livro (depois do livro.mjs, na mesma blockchain local).
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const SITE = process.env.API;
const B_END = '0x90f79bf6eb2c4f870365e785982e1f101e93b906';
const b = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
const erros = [];
let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra ? ' — ' + extra : '')); console.log('ok  ', nome); ok++; };

async function abrir(caminho, vp = { width: 1280, height: 900 }, esquema = 'light') {
  const p = await b.newPage({ viewport: vp, colorScheme: esquema });
  p.on('pageerror', (e) => erros.push(caminho + ': ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') erros.push(caminho + ' console: ' + m.text()); });
  await p.goto(SITE + caminho);
  return p;
}
const api = await fetch(SITE + '/api/livro?limite=500').then((x) => x.json());
const linhas = (p) => p.locator('#l-lista tr');

let p = await abrir('/livro');
await p.waitForFunction(() => document.querySelector('#l-existe').textContent !== '—');
caso('cartões preenchidos', (await p.textContent('#l-criado')) === '135.000', await p.textContent('#l-criado'));
caso('comprado / vendido', (await p.textContent('#l-trocas')) === '500 / 2.000', await p.textContent('#l-trocas'));
await p.waitForSelector('#l-lista .lv-tipo');
caso('começa com 20 movimentações', (await linhas(p).count()) === Math.min(20, api.lista.length));
caso('o botão "Carregar mais" só aparece se houver mais', (await p.isVisible('#l-mais')) === api.lista.length > 20);
while (await p.isVisible('#l-mais')) {
  const antes = await linhas(p).count();
  await p.click('#l-mais');
  await p.waitForFunction((n) => document.querySelectorAll('#l-lista tr').length > n, antes);
}
caso('"Carregar mais" chega em todas as movimentações', (await linhas(p).count()) === api.lista.length, String(api.lista.length));
caso('primeira linha é a compra, com o selo', (await p.textContent('#l-lista tr:first-child .lv-tipo')) === 'Compra');
caso('a pool aparece pelo nome', (await p.locator('#l-lista .lv-especial', { hasText: 'Pool da Uniswap' }).count()) >= 2);
caso('saque mostra "Contrato do Grão" como origem', (await p.locator('#l-lista tr:has(.lv-saque) td:nth-child(3) .lv-especial', { hasText: 'Contrato do Grão' }).count()) === 2);
caso('queima de mensagem tem o link do bloco', (await p.locator('#l-lista .lv-motivo a[href^="/blocos?bloco="]').count()) >= 1);
caso('a pool aparece pelo nome em "quem tem GRAO"', (await p.locator('#l-detentores .lv-especial', { hasText: 'Pool da Uniswap' }).count()) === 1);
caso('sem mais páginas, o botão "Carregar mais" fica escondido', !(await p.isVisible('#l-mais')));
caso('quem tem GRAO: tabela com %', (await p.locator('#l-detentores tr').count()) === api.detentores.length && /%$/.test(await p.textContent('#l-detentores tr:first-child td:last-child')));
await p.screenshot({ path: '/s/livro.png', fullPage: true });

// filtro por tipo: muda sozinho ao escolher
await p.selectOption('#l-tipo', 'venda');
await p.waitForFunction(() => document.querySelectorAll('#l-lista tr').length === 1);
caso('filtro de tipo: só a venda', (await p.textContent('#l-lista .lv-tipo')) === 'Venda');
caso('o filtro vai para o endereço da página', p.url().includes('tipo=venda'));
await p.click('#l-limpar');
await p.waitForFunction((n) => document.querySelectorAll('#l-lista tr').length === n, Math.min(20, api.lista.length));
caso('limpar volta tudo', !p.url().includes('tipo='));

// clicar numa carteira filtra por ela
await p.locator('#l-lista tr:first-child td:nth-child(4) .lv-conta').click();
await p.waitForFunction((b) => location.search.includes(b), B_END);
const soB = api.lista.filter((l) => l.de === B_END || l.para === B_END).length;
await p.waitForFunction((n) => document.querySelectorAll('#l-lista tr').length === n, soB);
caso('clicar na carteira mostra só as movimentações dela', (await linhas(p).count()) === soB);

// busca por apelido e por texto que não existe
await p.fill('#l-conta', 'ninguem-tem-esse-nome');
await p.click('#l-filtro button[type=submit]');
caso('apelido que não existe: aviso de erro', await p.isVisible('#l-erro'));
const ap = await fetch(SITE + '/api/apelidos').then((x) => x.json());
if (ap.lista[0]) {
  await p.fill('#l-conta', ap.lista[0].nome.toUpperCase());
  await p.click('#l-filtro button[type=submit]');
  await p.waitForFunction((a) => location.search.includes(a), ap.lista[0].conta);
  caso('busca pelo apelido (sem ligar para maiúscula) acha a carteira', !(await p.isVisible('#l-erro')));
}

// abrir com o filtro no endereço
p = await abrir('/livro?tipo=compra');
await p.waitForSelector('#l-lista .lv-tipo');
caso('endereço com ?tipo=compra já abre filtrado', (await linhas(p).count()) === 1 && (await p.inputValue('#l-tipo')) === 'compra');
caso('compra mostra o ETH só quando sabe (aqui não tem troca de verdade)', (await p.locator('#l-lista .lv-eth').count()) === 0);

// inglês, celular, escuro
p = await abrir('/en/livro', { width: 390, height: 844 }, 'dark');
await p.waitForSelector('#l-lista .lv-tipo');
caso('inglês: selo "Buy"', (await p.textContent('#l-lista tr:first-child .lv-tipo')) === 'Buy');
caso('celular: a página não rola para o lado', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
await p.screenshot({ path: '/s/livro-en-celular.png', fullPage: true });

// links para o livro
p = await abrir('/transparencia');
caso('Transparência tem link para o livro', (await p.locator('a.n-link[href="/livro"]').count()) === 1);
caso('rodapé tem link para o livro', (await p.locator('footer a[href="/livro"]').count()) === 1);
p = await abrir('/en/saques');
caso('Saques (inglês) aponta para o Ledger', (await p.locator('a[href="/en/livro"]').count()) >= 1);

caso('nenhum erro de JavaScript nas páginas', erros.length === 0, erros.join(' | '));
await b.close();
console.log(`\n${ok} casos da tela do livro passaram`);
