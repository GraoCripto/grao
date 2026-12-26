import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
const SITE = process.env.API;
const b = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
const erros = [];
let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra !== undefined ? ' — ' + extra : '')); console.log('ok  ', nome); ok++; };
async function navegador({ chave, metamask, largura = 1280, escuro = false } = {}) {
  const ctx = await b.newContext({ viewport: { width: largura, height: 900 }, colorScheme: escuro ? 'dark' : 'light' });
  if (chave) await ctx.addInitScript((k) => { if (!localStorage.getItem('grao.identidade') && !localStorage.getItem('grao.carteira')) localStorage.setItem('grao.identidade', k); }, '0x' + chave.repeat(32));
  if (metamask) {
    const w = privateKeyToAccount('0x' + metamask.repeat(32));
    await ctx.exposeFunction('__assinar', (hex) => w.signMessage({ message: { raw: hex } }));
    await ctx.addInitScript((end) => { window.ethereum = { request: async ({ method, params }) => { if (method === 'eth_requestAccounts') return [end]; if (method === 'personal_sign') return window.__assinar(params[0]); throw new Error(method); } }; }, w.address);
  }
  const p = await ctx.newPage();
  p.on('pageerror', (e) => erros.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) erros.push('console: ' + m.text()); });
  p.on('dialog', (d) => d.accept());
  return p;
}
const semRolagem = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const texto = (p, s) => p.textContent(s);

// visitante
let v = await navegador();
await v.goto(SITE + '/comunidade'); await v.waitForSelector('.co-linha');
caso('visitante lê a lista e não escreve', (await v.isDisabled('#co-novo')) && /Comece a minerar/.test(await texto(v, '#co-entrada')));
caso('menu mostra a Comunidade marcada', (await v.getAttribute('.menu a[href="/comunidade"]', 'aria-current')) === 'page');

// minerador com a carteira do navegador
const p = await navegador({ chave: '11' });
await p.goto(SITE + '/comunidade');
await p.click('#co-entrar-local'); await p.waitForSelector('.co-eu');
caso('entrou com a carteira do navegador e aparece o apelido', /Semeador/.test(await texto(p, '.co-eu')));
await p.click('#co-novo');
caso('Avisos não aparece para quem não é o criador', !(await p.$$eval('#co-secao option', (o) => o.map((x) => x.value))).includes('avisos'));
await p.fill('#co-titulo', 'oi'); await p.fill('#co-texto', 'x y'); await p.click('#co-form-assunto [type=submit]');
caso('título curto é avisado', /curto/.test(await texto(p, '#co-status')));
await p.selectOption('#co-secao', 'mineracao');
await p.fill('#co-titulo', 'Qual placa de vídeo rende mais no navegador?');
await p.fill('#co-texto', 'Tenho uma GTX 1650 e faço uns 250 MH/s.\n\nAlguém tem uma RTX? Quanto dá? <img src=x onerror=alert(1)>');
await p.click('#co-form-assunto [type=submit]'); await p.waitForSelector('.co-abertura');
const url = p.url();
caso('assunto publicado e aberto; HTML aparece como texto', /<img src=x/.test(await texto(p, '.co-abertura .co-corpo')) && (await p.$$('.co-corpo img')).length === 0);
caso('medalhas ao lado do nome', (await p.$$('.co-abertura .co-medalha')).length >= 2);

// outro minerador pela MetaMask, em inglês
const q = await navegador({ metamask: '22' });
await q.goto(url.replace('/comunidade', '/en/comunidade')); await q.waitForSelector('.co-abertura');
caso('link do assunto funciona em inglês', /1 reply|No replies/.test(await texto(q, '#co-assunto h2')));
await q.click('#co-entrar-mm'); await q.waitForSelector('#co-resposta');
await q.fill('#co-resposta', 'My RTX 3060 does around 800 MH/s in the browser.'); await q.click('#co-assunto .co-form [type=submit]');
await q.waitForFunction(() => document.querySelectorAll('.co-post').length === 2);
caso('resposta pela MetaMask publicada', /RTX 3060/.test(await texto(q, '#co-assunto')));
await q.fill('#co-resposta', 'Look at https://exemplo.com for more'); await q.click('#co-assunto .co-form [type=submit]');
await q.waitForFunction(() => /needs approval/.test(document.getElementById('co-resposta-status')?.textContent || ''));
caso('resposta com link avisa que espera aprovação', /Waiting for approval/.test(await texto(q, '.co-pendente')));
await v.goto(url); await v.waitForSelector('.co-abertura');
caso('visitante não vê a que espera aprovação', (await v.$$('.co-post')).length === 2);

// criador
const c = await navegador({ metamask: '99' });
await c.goto(url); await c.click('#co-entrar-mm'); await c.waitForSelector('.co-pendente .co-acao');
await c.click('.co-pendente .co-acao:has-text("Aprovar")'); await c.waitForFunction(() => !document.querySelector('.co-pendente'));
caso('criador aprova pela página', true);
await v.reload(); await v.waitForSelector('.co-abertura');
caso('depois de aprovada, todos veem (o link fica como texto)', (await v.$$('.co-post')).length === 3 && (await v.$$('.co-corpo a')).length === 0);
await c.goto(SITE + '/comunidade'); await c.waitForSelector('.co-linha'); await c.click('#co-novo'); await c.selectOption('#co-secao', 'avisos');
await c.fill('#co-titulo', 'Bem-vindos à Comunidade do Grão'); await c.fill('#co-texto', 'Este é o lugar para dúvidas, dicas e ideias. Veja https://graocripto.com.br/como-funciona.');
await c.click('#co-form-assunto [type=submit]'); await c.waitForSelector('#co-assunto .co-criador');
caso('criador aparece marcado e o link dele funciona', (await c.getAttribute('.co-corpo a', 'href')) === 'https://graocripto.com.br/como-funciona');
await c.click('.co-acao:has-text("Fixar")'); await c.waitForSelector('.co-acao:has-text("Desafixar")');

// apagar, sair, voltar
await p.goto(url); await p.waitForSelector('#co-resposta');
await p.fill('#co-resposta', 'Vou apagar esta.'); await p.click('#co-assunto .co-form [type=submit]'); await p.waitForFunction(() => document.querySelectorAll('.co-post').length === 4);
await p.click('.co-post:last-of-type .co-acao:has-text("Apagar")'); await p.waitForFunction(() => document.querySelectorAll('.co-post').length === 3);
caso('quem escreveu apaga a própria resposta', true);
await p.click('.co-voltar'); await p.waitForSelector('.co-linha');
caso('voltar mostra a lista, com o fixado em primeiro', /Bem-vindos/.test(await texto(p, '.co-linha')));
await p.goBack(); await p.waitForSelector('.co-abertura:visible');
caso('botão voltar do navegador funciona', /GTX 1650/.test(await texto(p, '.co-abertura')));
await p.goto(SITE + '/comunidade'); await p.waitForSelector('.co-eu');
caso('continua dentro depois de recarregar', true);
await p.click('#co-secoes button:has-text("Mineração")'); await p.waitForFunction(() => document.querySelectorAll('.co-linha').length === 1);
caso('filtro por seção', /secao=mineracao/.test(p.url()));
await p.click('#co-secoes button:has-text("Tudo")'); await p.waitForFunction(() => document.querySelectorAll('.co-linha').length > 1);
await p.screenshot({ path: '/s/com-lista.png', fullPage: true });
await p.click('#co-novo'); await p.fill('#co-titulo', 'Mostrar quanto falta para o próximo registro'); await p.fill('#co-texto', 'Seria bom ver um relógio na página Carteira.'); await p.screenshot({ path: '/s/com-novo.png', fullPage: true });
await p.goto(url); await p.waitForSelector('#co-resposta'); await p.screenshot({ path: '/s/com-assunto.png', fullPage: true });

// carteira com senha
const s = await navegador({ chave: '44' });
await s.goto(SITE + '/carteira'); await s.waitForSelector('#cw-aberta:not(.oculto)');
const temSenha = await s.evaluate(async () => {
  const enc = new TextEncoder(), b64 = (u) => btoa(String.fromCharCode(...u));
  const pk = localStorage.getItem('grao.identidade'), sal = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const base = await crypto.subtle.importKey('raw', enc.encode('segredo1'), 'PBKDF2', false, ['deriveKey']);
  const ch = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: sal, iterations: 310000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const dados = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, ch, enc.encode(JSON.stringify({ pk, frase: null }))));
  return { cifra: { sal: b64(sal), iv: b64(iv), dados: b64(dados) } };
});
await s.evaluate(([x, e]) => { localStorage.setItem('grao.carteira', JSON.stringify({ endereco: e, ...x })); localStorage.removeItem('grao.identidade'); }, [temSenha, privateKeyToAccount('0x' + '44'.repeat(32)).address]);
await s.goto(SITE + '/comunidade'); await s.waitForSelector('#co-senha');
await s.fill('#co-senha', 'errada'); await s.click('#co-entrar-local'); await s.waitForFunction(() => /senha errada/.test(document.getElementById('co-entrada').textContent));
await s.fill('#co-senha', 'segredo1'); await s.click('#co-entrar-local'); await s.waitForSelector('.co-eu');
caso('carteira com senha: senha errada avisa, a certa entra', true);

// quem nunca minerou
const f = await navegador({ chave: '66' });
await f.goto(SITE + '/en/comunidade'); await f.click('#co-entrar-local'); await f.waitForFunction(() => /must have mined/.test(document.getElementById('co-entrada').textContent));
caso('quem nunca minerou recebe a explicação', true);

// outras páginas
for (const [cam, arq] of [['/', 'com-inicio'], ['/minerar', null], ['/en/', null], ['/en/minerar', null]]) {
  await v.goto(SITE + cam); await v.waitForSelector('#conversas-quadro:not(.oculto) .cv-item');
  caso(`quadro de conversas em ${cam}`, (await v.$$('.cv-item')).length >= 2);
  if (arq) await (await v.$('#conversas-quadro')).screenshot({ path: `/s/${arq}.png` });
}
await v.click('.cv-item'); await v.waitForSelector('.co-abertura');
caso('clicar no quadro abre o assunto', /assunto=\d+/.test(v.url()));
await v.goto(SITE + '/ranking'); caso('Ranking tem o convite', await v.isVisible('main a[href="/comunidade"]'));
caso('o menu cabe numa linha no computador', !(await v.evaluate(() => document.querySelector('.topo').classList.contains('compacto'))));

// celular e escuro
const m = await navegador({ chave: '22', largura: 390, escuro: true });
await m.goto(SITE + '/comunidade'); await m.click('#co-entrar-local'); await m.waitForSelector('.co-eu'); await m.waitForSelector('.co-linha');
caso('celular: lista sem rolagem lateral', await semRolagem(m));
await m.screenshot({ path: '/s/com-celular.png' });
await m.goto(url); await m.waitForSelector('.co-abertura');
caso('celular: assunto sem rolagem lateral', await semRolagem(m));
await m.screenshot({ path: '/s/com-celular-assunto.png', fullPage: true });
await m.goto(SITE + '/'); await m.waitForSelector('.cv-item');
caso('celular: início sem rolagem lateral', await semRolagem(m));
caso('nenhum erro de JavaScript', erros.length === 0, erros.join(' | '));
console.log(`\n${ok} casos ok (tela da Comunidade)`);
await b.close();
