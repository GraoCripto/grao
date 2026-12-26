// Tela da carteira do navegador: criar, 12 palavras, senha, recuperar, saque e envio sem taxa.
// Contra o servidor e o anvil de testes/rodar-carteira.sh. Nada de GRAO ou ETH reais.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createPublicClient, http, parseAbi } from '../servidor/node_modules/viem/_esm/index.js';
import { mnemonicToAccount, privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';

const SITE = process.env.API, RPC = process.env.RPC_URL, C = process.env.CONTRATO;
const leitor = createPublicClient({ chain: { id: 31337, name: 'anvil', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } }, transport: http(RPC) });
const saldo = (a) => leitor.readContract({ address: C, abi: parseAbi(['function balanceOf(address) view returns (uint256)']), functionName: 'balanceOf', args: [a] });
const b = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
const erros = [];
let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra ? ' — ' + extra : '')); console.log('ok  ', nome); ok++; };
async function abrir(caminho, vp = { width: 1280, height: 900 }) {
  const ctx = await b.newContext({ viewport: vp });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => erros.push(caminho + ': ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) erros.push(caminho + ' console: ' + m.text()); });
  p.on('dialog', (d) => d.accept());
  await p.goto(SITE + caminho);
  return p;
}
const visivel = (p, id) => p.locator('#' + id).isVisible();
const ls = (p) => p.evaluate(() => ({ ...localStorage }));

// 1) criar carteira e ver as 12 palavras
let p = await abrir('/carteira');
await p.waitForSelector('#cw-nova:not(.oculto)');
caso('sem carteira: aparece "Criar carteira"', await visivel(p, 'cw-criar'));
await p.screenshot({ path: '/s/carteira-nova.png', fullPage: false });
await p.click('#cw-criar');
await p.waitForSelector('#cw-aberta:not(.oculto)');
caso('carteira criada: endereço na tela e aviso para guardar a cópia', /^0x[0-9a-fA-F]{40}$/.test(await p.textContent('#cw-endereco')) && await visivel(p, 'cw-aviso-copia'));
const end = await p.textContent('#cw-endereco');
caso('a consulta da página usa a carteira nova', (await p.inputValue('#c-endereco')) === end.toLowerCase());
caso('"Mostrar" só libera depois de confirmar que está sozinho', await p.isDisabled('#cw-mostrar-copia'));
await p.check('#cw-sozinho');
await p.click('#cw-mostrar-copia');
const palavras = await p.locator('#cw-palavras li').allTextContents();
caso('aparecem 12 palavras', palavras.length === 12, palavras.join(' '));
caso('as 12 palavras dão o mesmo endereço em qualquer carteira (caminho da MetaMask)', mnemonicToAccount(palavras.join(' ')).address === end);
await p.screenshot({ path: '/s/carteira-palavras.png', fullPage: false });
await p.click('#cw-guardei');
caso('depois de "Já anotei", as palavras somem da tela e o aviso some', (await p.locator('#cw-palavras li').count()) === 0 && !(await visivel(p, 'cw-aviso-copia')));

// 2) senha
await p.click('[data-painel="cw-senha"]');
await p.fill('#cw-senha-nova', 'abc');
await p.click('#cw-senha-botao');
caso('senha curta é recusada', /6 caracteres/.test(await p.textContent('#cw-senha-status')));
await p.fill('#cw-senha-nova', 'senha-de-teste');
await p.click('#cw-senha-botao');
await p.waitForFunction(() => /Senha definida/.test(document.getElementById('cw-senha-status').textContent));
let guardado = await ls(p);
caso('com senha, nem a chave nem as palavras ficam legíveis no navegador', !guardado['grao.identidade'] && !JSON.stringify(guardado).includes(palavras[0] + ' ' + palavras[1]) && JSON.parse(guardado['grao.carteira']).cifra);
await p.reload();
await p.waitForSelector('#cw-trancada:not(.oculto)');
caso('ao voltar, a carteira aparece trancada', (await p.textContent('#cw-trancada-end')) === end);
await p.fill('#cw-senha-entrar', 'errada');
await p.click('#cw-destrancar');
await p.waitForFunction(() => /Senha errada/.test(document.getElementById('cw-trancada-status').textContent));
caso('senha errada não abre', !(await visivel(p, 'cw-aberta')));
await p.fill('#cw-senha-entrar', 'senha-de-teste');
await p.click('#cw-destrancar');
await p.waitForSelector('#cw-aberta:not(.oculto)');
await p.click('[data-painel="cw-copia"]');
await p.check('#cw-sozinho');
await p.click('#cw-mostrar-copia');
caso('senha certa abre e as palavras continuam as mesmas', (await p.locator('#cw-palavras li').allTextContents()).join(' ') === palavras.join(' '));
await p.context().close();

// 3) recuperar: palavras erradas, palavras de teste conhecidas
p = await abrir('/carteira');
await p.waitForSelector('#cw-nova:not(.oculto)');
await p.click('#cw-abrir-recuperar');
await p.fill('#cw-frase', 'banana abacaxi uva');
await p.click('#cw-recuperar-botao');
caso('palavras inválidas são recusadas', /não conferem/.test(await p.textContent('#cw-nova-status')));
await p.fill('#cw-frase', 'test test test test test test test test test test test junk');
await p.click('#cw-recuperar-botao');
await p.waitForSelector('#cw-aberta:not(.oculto)');
caso('as 12 palavras de teste dão o endereço conhecido (igual à MetaMask)', (await p.textContent('#cw-endereco')) === '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
await p.context().close();

// 4) recuperar pela chave, sacar sem taxa e enviar sem taxa
const R = privateKeyToAccount('0x' + '55'.repeat(32));
const Y = '0x' + 'a1'.repeat(20);
p = await abrir('/carteira');
await p.waitForSelector('#cw-nova:not(.oculto)');
await p.click('#cw-abrir-recuperar');
await p.fill('#cw-frase', '0x' + '55'.repeat(32));
await p.click('#cw-recuperar-botao');
await p.waitForSelector('#cw-aberta:not(.oculto)');
caso('recuperou pela chave secreta', (await p.textContent('#cw-endereco')) === R.address);
await p.waitForSelector('#c-sacar-gratis:not(.oculto)', { timeout: 30_000 });
caso('aparece "Sacar … sem taxa"', /sem taxa/.test(await p.textContent('#c-sacar-gratis')));
await p.screenshot({ path: '/s/carteira-sacar.png', fullPage: true });
await p.click('#c-sacar-gratis');
await p.waitForFunction(() => /Saque feito|recusou|demorando|não realizado/.test(document.getElementById('c-saque-status').textContent), null, { timeout: 90_000 });
caso('saque sem taxa feito pela tela', /Saque feito/.test(await p.textContent('#c-saque-status')), await p.textContent('#c-saque-status'));
const graoR = await saldo(R.address);
caso('o GRAO chegou na carteira do navegador, que não tem ETH', graoR > 0n && (await leitor.getBalance({ address: R.address })) === 0n);
await p.waitForFunction(() => document.getElementById('cw-grao').textContent !== '—' && document.getElementById('cw-grao').textContent !== '0');
caso('depois do saque a tela já mostra tudo sacado e não oferece o mesmo saque de novo', (await p.textContent('#c-disponivel')).startsWith('0') && !(await visivel(p, 'c-sacar-gratis')), await p.textContent('#c-disponivel'));
await p.click('[data-painel="cw-enviar"]');
await p.fill('#cw-para', Y);
await p.fill('#cw-valor', '10,5');
await p.click('#cw-enviar-botao');
await p.waitForFunction(() => /Pronto|recusou|demorando|Não foi/.test(document.getElementById('cw-enviar-status').textContent), null, { timeout: 90_000 });
caso('envio sem taxa feito pela tela', /Pronto/.test(await p.textContent('#cw-enviar-status')), await p.textContent('#cw-enviar-status'));
caso('o destino recebeu 10,5 GRAO', (await saldo(Y)) === 105n * 10n ** 17n);
await p.fill('#cw-para', 'nada');
await p.click('#cw-enviar-botao');
caso('destino inválido é barrado na tela', /inválido/.test(await p.textContent('#cw-enviar-status')));
await p.fill('#cw-para', Y);
await p.fill('#cw-valor', '999999999');
await p.click('#cw-enviar-botao');
caso('valor acima do saldo é barrado na tela', /insuficiente/.test(await p.textContent('#cw-enviar-status')));
await p.click('[data-painel="cw-receber"]');
caso('receber mostra o QR', (await p.locator('#cw-qr svg').count()) === 1);
await p.screenshot({ path: '/s/carteira-aberta.png', fullPage: true });
// tirar a carteira do navegador
await p.click('[data-painel="cw-mais"]');
caso('"Tirar a carteira" só libera depois de confirmar', await p.isDisabled('#cw-esquecer'));
await p.check('#cw-esquecer-ok');
await p.click('#cw-esquecer');
await p.waitForSelector('#cw-nova:not(.oculto)');
guardado = await ls(p);
caso('carteira tirada: nada da chave sobra no navegador', !guardado['grao.identidade'] && !guardado['grao.carteira']);
await p.context().close();

// 5) inglês e celular
p = await abrir('/en/carteira', { width: 390, height: 844 });
await p.waitForSelector('#cw-nova:not(.oculto)');
caso('inglês: "Create wallet"', (await p.textContent('#cw-criar')) === 'Create wallet');
await p.click('#cw-criar');
await p.waitForSelector('#cw-aberta:not(.oculto)');
caso('celular: sem rolagem lateral', await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
await p.screenshot({ path: '/s/carteira-celular.png', fullPage: true });
await p.context().close();

caso('sem erros de JavaScript nas páginas', erros.length === 0, erros.join(' | '));
await b.close();
console.log(`\n${ok} casos ok (tela da carteira)`);
