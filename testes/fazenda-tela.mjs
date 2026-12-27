// Telas da Fazenda e da Cápsula com carteiras de mentira (anvil). As duas correm ao mesmo tempo.
import * as K from '../comum/capsula.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createWalletClient, http } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
const SITE = process.env.API, RPC = process.env.RPC_URL;
const chain = { id: 31337, name: 'anvil', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const [A, B] = ['5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a', '7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6'].map((k) => privateKeyToAccount('0x' + k));
const b = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
const erros = []; let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra !== undefined ? ' — ' + extra : '')); console.log('ok  ', nome); ok++; };
async function navegador({ quieto, metamask, local, largura = 1280, escuro = false, movel = false } = {}) {
  const ctx = await b.newContext({ viewport: { width: largura, height: 900 }, colorScheme: escuro ? 'dark' : 'light', hasTouch: movel, isMobile: movel, acceptDownloads: true, ...(quieto ? { reducedMotion: 'reduce' } : {}) });
  ctx.setDefaultTimeout(60_000);
  if (local) await ctx.addInitScript((k) => { if (!localStorage.getItem('grao.carteira')) localStorage.setItem('grao.identidade', k); }, '0x' + local.repeat(32));
  if (metamask) {
    const c = createWalletClient({ chain, transport: http(RPC), account: metamask });
    await ctx.exposeFunction('__tx', (tx) => c.sendTransaction({ to: tx.to, data: tx.data }));
    await ctx.exposeFunction('__assinar', (hex) => metamask.signMessage({ message: { raw: hex } }));
    await ctx.addInitScript(({ conta, rpc }) => { let id = 0; window.ethereum = { on() {}, removeListener() {}, async request({ method, params }) {
      if (/^eth_(requestA|a)ccounts$/.test(method)) return [conta];
      if (method === 'eth_chainId') return '0x7a69';
      if (method === 'personal_sign') return window.__assinar(params[0]);
      if (method === 'eth_sendTransaction') { if (window.__demora) await new Promise((r) => { window.__soltar = r; }); if (window.__negar) throw Object.assign(new Error('User rejected'), { code: 4001 }); return window.__tx(params[0]); }
      const r = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) }).then((x) => x.json());
      if (r.error) throw new Error(r.error.message); return r.result;
    } }; }, { conta: metamask.address, rpc: RPC });
  }
  const p = await ctx.newPage();
  p.on('pageerror', (e) => erros.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/status of (400|401|404|409)/.test(m.text())) erros.push('console: ' + m.text()); });
  p.on('dialog', (d) => d.accept());
  return p;
}
const cabe = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const foto = (p, n, full = true) => p.screenshot({ path: `/s/${n}.png`, fullPage: full });
const espera = (p, sel, re) => p.waitForFunction(([s, r]) => new RegExp(r).test(document.querySelector(s)?.textContent || ''), [sel, re]);

/** Toca no quadradinho (x, y) do mapa, como um dedo ou o mouse. */
const naTela = async (p, x, y) => { await p.locator('#fz-cena').scrollIntoViewIfNeeded(); const [a, b] = await p.evaluate(([i, j]) => document.getElementById('fz-cena').naTela(i, j), [x, y]); const c = await p.locator('#fz-cena').boundingBox(); assert.ok(a > 0 && b > 0 && a < c.width && b < c.height, `quadradinho ${x},${y} fora da vista: ${a},${b}`); return [c.x + a, c.y + b]; };
const toca = async (p, x, y) => p.mouse.click(...await naTela(p, x, y));
/** Quantas cores diferentes o mapa tem (tela em branco teria uma). */
const cores = (p) => p.evaluate(() => { const c = document.getElementById('fz-cena'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, s = new Set(); for (let i = 0; i < d.length; i += 4 * 37) s.add(d[i] << 16 | d[i + 1] << 8 | d[i + 2]); return s.size; });
async function fazenda() {
  { const x = await navegador(); let barrar = true;
    await x.route('**/api/fazenda', (r) => (barrar ? r.fulfill({ status: 404, contentType: 'application/json', body: '{"erro":"muitos pedidos, espere um minuto"}' }) : r.continue()));
    await x.goto(SITE + '/fazenda'); await x.waitForSelector('#fz-denovo'); barrar = false; await x.click('#fz-denovo'); await x.waitForSelector('#fz-entrar strong');
    caso('se a primeira carga falha, "Tentar de novo" abre a fazenda', (await x.textContent('#fz-recado')) === ''); await x.context().close(); }
  const v = await navegador();
  await v.goto(SITE + '/fazenda'); await v.waitForSelector('#fz-entrar strong'); await v.waitForTimeout(600);
  caso('visitante vê a fazenda de exemplo, a vila e o convite', (await cores(v)) > 40 && /minerar/.test(await v.textContent('#fz-entrar')) && /construir/.test(await v.textContent('#fz-vila-titulo')) && !(await v.isVisible('#fz-tudo')));
  // o pato do lago de mostra (canto 1,8): pontos do lago em dois momentos
  const lago = (q) => q.evaluate(() => { const c = document.getElementById('fz-cena'), [x, y] = c.naTela(2, 9), k = c.width / c.getBoundingClientRect().width; return [...c.getContext('2d').getImageData(Math.round((x - 60) * k), Math.round((y - 40) * k), Math.round(120 * k), Math.round(80 * k)).data]; });
  const mudou = async (q, ms) => { const a = await lago(q); await q.waitForTimeout(ms); const b2 = await lago(q); let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b2[i]) > 40) n++; return n; };
  { const n = await mudou(v, 1200); caso('o pato nada no lago', n > 60, n); }
  { const x = await navegador({ quieto: true }); await x.goto(SITE + '/fazenda'); await x.waitForSelector('#fz-entrar strong'); await x.waitForTimeout(600); const n = await mudou(x, 1200); caso('quem pede menos movimento vê o pato parado', n === 0, n); await x.context().close(); }
  await v.click('#fz-ver-vila'); await v.waitForTimeout(700);
  const tocaObra = async (q, i) => { const [a, b] = await q.evaluate((n) => document.getElementById('fz-cena').obraNaTela(n), i), c = await q.locator('#fz-cena').boundingBox(); assert.ok(a > 0 && b > 0 && a < c.width && b < c.height, 'obra fora da vista ' + i); await q.mouse.click(c.x + a, c.y + b); };
  const falas = []; for (let i = 0; i < 8; i++) { await tocaObra(v, i); falas.push(await v.textContent('#fz-recado')); }
  caso('na vila, cada obra diz o que é: 2 prontas, a ponte em obra, 5 por fazer', falas.filter((x) => /já construíd/.test(x)).length === 2 && /^A ponte: a obra desta semana.*36 de 60/.test(falas[2]) && falas.filter((x) => /ainda vai ser/.test(x)).length === 5 && new Set(falas).size === 8, falas.join(' | '));
  { const cor = await v.evaluate(() => { const c = document.getElementById('fz-cena'), [x, y] = c.obraNaTela(2), k = c.width / c.getBoundingClientRect().width, d = c.getContext('2d').getImageData(Math.round((x + 8) * k), Math.round((y - 40) * k), Math.round(90 * k), Math.round(90 * k)).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 210) < 9 && Math.abs(d[i + 1] - 160) < 9 && Math.abs(d[i + 2] - 103) < 9) n++; return n; });
    caso('a parte já feita da ponte aparece', cor > 150, cor); }
  await foto(v, 'fazenda-visitante');
  await v.click('[data-visitar]'); await espera(v, '#fz-painel h2', 'Semeador');
  caso('visitante visita, mas não rega', (await v.locator('#fz-ajudar').count()) === 0);
  await v.context().close();

  const p = await navegador({ metamask: A });
  await p.goto(SITE + '/fazenda'); await p.click('#entrar-mm'); await p.waitForSelector('[data-aba]'); await p.waitForTimeout(500);
  caso('entrou e ganhou a fazenda nova', (await p.textContent('#fz-n-sacas')) === '10' && (await p.isDisabled('#fz-tudo-colher')));
  await foto(p, 'fazenda-nova', false);
  await toca(p, 3, -3); await espera(p, '#fz-recado', 'Morro, ainda mata fechada'); caso('tocar na mata explica a área e abre Construir', (await p.getAttribute('[data-aba=construir]', 'aria-pressed')) === 'true'); await p.click('[data-aba=sementes]');
  await toca(p, 6, 5); await espera(p, '#fz-recado', 'Plantou Arábica');
  await toca(p, 6, 5); await espera(p, '#fz-recado', 'Regado');
  caso('plantou e regou tocando no mapa', /3 h/.test(await p.textContent('#fz-recado')), await p.textContent('#fz-recado'));
  await toca(p, 6, 5); await espera(p, '#fz-recado', 'Ainda está molhado');
  await p.click('[data-modo=adubo]'); await toca(p, 6, 5); await espera(p, '#fz-recado', 'adiantou');
  caso('adubo usado', (await p.textContent('#fz-n-adubo')) === '2');
  await p.click('[data-semente="2.0.0.0"]'); await p.focus('#fz-cena'); await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight'); await espera(p, '#fz-recado', 'lote vazio'); await p.keyboard.press('Enter'); await espera(p, '#fz-recado', 'Plantou Bourbon');
  caso('anda e planta pelo teclado', true);
  { const a = await naTela(p, 6, 5); await p.mouse.move(a[0], a[1] + 60); await p.mouse.down(); await p.mouse.move(a[0] + 60, a[1] + 100, { steps: 6 }); await p.mouse.up(); const d = await naTela(p, 6, 5);
    caso('arrastar anda pelo mapa e não toca em nada', Math.abs(d[0] - a[0] - 60) < 3 && Math.abs(d[1] - a[1] - 40) < 3 && /Plantou Bourbon/.test(await p.textContent('#fz-recado')), [a, d].join(' ')); }
  { const n = (x) => naTela(p, 7, 5).then((q) => naTela(p, 6, 5).then((w) => Math.hypot(q[0] - w[0], q[1] - w[1]))), a = await n(); await p.click('#fz-mais'); const d = await n(); caso('o botão + aproxima', d > a * 1.2); await p.click('#fz-ver'); await p.click('#fz-ver'); }
  await p.click('[data-aba=sementes]'); await p.click('[data-semente="0.0.0.0"]'); await p.click('#fz-tudo-plantar'); await espera(p, '#fz-recado', 'em 4 lotes'); await p.click('#fz-tudo-regar'); await espera(p, '#fz-recado', 'Regou 5 plantas');
  caso('plantar tudo e regar tudo', await p.isDisabled('#fz-tudo-regar') && await p.isDisabled('#fz-tudo-plantar'));
  await p.click('[data-aba=loja]'); await p.click('[data-item=flores]'); await toca(p, 6, 5); await espera(p, '#fz-recado', 'Não cabe aí');
  await toca(p, 9, 8); await espera(p, '#fz-recado', 'Flores: agora');
  caso('pôs flores onde quis', (await p.textContent('#fz-n-sacas')) === '7');
  await p.click('[data-modo=mover]'); await toca(p, 9, 8); await espera(p, '#fz-recado', 'lugar novo'); await toca(p, 10, 9); await espera(p, '#fz-recado', 'mudou de lugar');
  await p.click('[data-modo=guardar]'); await toca(p, 10, 9); await espera(p, '#fz-recado', 'guardado');
  caso('mudou as flores de lugar e guardou', (await p.locator('[data-item=guardado-flores]').count()) === 1);
  await p.click('[data-item=guardado-flores]'); await toca(p, 5, 9); await espera(p, '#fz-recado', 'Flores: agora');
  caso('pôs de novo sem pagar', (await p.textContent('#fz-n-sacas')) === '7' && (await p.locator('[data-item=guardado-flores]').count()) === 0);
  await p.click('[data-modo=cuidar]');
  await p.click('[data-aba=cruzar]');
  caso('cruzar começa desligado', await p.isDisabled('#fz-cruzar'));
  await p.selectOption('#fz-cruz-0', '0.0.0.0'); await p.selectOption('#fz-cruz-1', '2.0.0.0'); await p.click('#fz-cruzar'); await p.waitForSelector('.fz-achado');
  caso('cruzou e mostra o que nasceu', (await p.textContent('#fz-n-sacas')) === '2' && /descobriu|Nasceu/.test(await p.textContent('.fz-achado')));
  if (await p.locator('.fz-batizar').count()) { await p.fill('.fz-batizar input', 'Sereno'); await p.click('.fz-batizar button'); await espera(p, '#fz-catalogo', 'Sereno'); caso('deu nome ao café e ele está no catálogo', true); }
  await p.click('[data-aba=loja]');
  caso('sem GRAO a loja fica desligada', await p.isDisabled('[data-item=ipe]'));
  await p.evaluate(() => { window.__negar = true; }); await p.click('[data-recarga="5000"]'); await p.waitForSelector('#pg-cancelar');
  caso('sem carteira do site, só a MetaMask pode pagar, e há o link para criar uma', await p.isDisabled('#pg-navegador') && !(await p.isDisabled('#pg-metamask')) && (await p.getAttribute('.pg-opcao a', 'href')) === '/carteira');
  await p.click('#pg-cancelar'); caso('cancelar na janelinha não faz nada', (await p.locator('dialog').count()) === 0 && (await p.textContent('#fz-recado')) === '');
  await p.click('[data-recarga="5000"]'); await p.click('#pg-metamask'); await espera(p, '#fz-recado', 'Cancelado');
  await p.click('[data-recarga="100000"]'); await p.click('#pg-metamask'); await espera(p, '#fz-recado', 'precisa de 100.000');
  caso('cancelar ou não ter saldo não cobra', true);
  await p.evaluate(() => { window.__negar = false; }); // carteira aberta: os botões somem, e recarregar a página não deixa pagar outra vez às cegas
  const aviso = '.pg-aviso', loja = async () => { await p.waitForSelector('[data-aba=loja]'); await p.click('[data-aba=loja]'); };
  await p.evaluate(() => { window.__demora = true; }); await p.click('[data-recarga="5000"]'); await p.click('#pg-metamask'); await espera(p, aviso, '5.000 GRAO aberto na sua carteira');
  caso('com a carteira aberta, não há botão para pagar outra vez', (await p.locator('[data-recarga]').count()) === 0 && (await p.locator('#pg-liberar').count()) === 0);
  await p.evaluate(() => { window.__negar = true; window.__soltar(); }); await espera(p, '#fz-recado', 'Nada foi queimado');
  caso('cancelou na carteira: os botões voltam', (await p.locator('[data-recarga]:enabled').count()) === 3 && (await p.locator(aviso).count()) === 0);
  await p.evaluate(() => { window.__negar = false; }); await p.click('[data-recarga="5000"]'); await p.click('#pg-metamask'); await espera(p, aviso, 'aberto na sua carteira');
  await p.reload(); await loja(); await p.waitForSelector(aviso);
  caso('recarregou com a carteira aberta: o aviso continua, sem botão de pagar', (await p.locator('[data-recarga]').count()) === 0 && await p.isVisible('#pg-liberar'));
  await p.click('#pg-liberar'); await p.waitForSelector('[data-recarga="5000"]:enabled');
  // enviado e a página recarregada antes de o servidor ler
  await p.click('[data-recarga="5000"]'); await p.click('#pg-metamask'); await espera(p, aviso, '5.000 GRAO em andamento.*não dá mais para cancelar');
  caso('enviado: avisa que não dá para cancelar nem pagar de novo', (await p.locator('[data-recarga]').count()) === 0); await foto(p, 'pagar-andamento', false);
  await p.reload(); await loja(); await espera(p, '#fz-recado', 'Pronto: 5.000 GRAO entraram na fazenda. Agora ela tem 5.000');
  caso('recarregou depois de enviar: entra sozinho e os botões voltam', (await p.locator(aviso).count()) === 0 && (await p.locator('[data-recarga]:enabled').count()) === 3);
  caso('queimou 5.000 GRAO pela carteira e virou crédito', true);
  await p.click('[data-item=ipe]'); await toca(p, 9, 9); await espera(p, '#fz-recado', 'Ipê-amarelo: agora');
  caso('comprou o ipê e pôs no mapa', (await p.textContent('#fz-n-grao')) === '1.000' && (await p.getAttribute('[data-modo=cuidar]', 'aria-pressed')) === 'true');
  await p.click('[data-aba=vizinhos]'); await p.locator('.fz-vizinhos li', { hasText: 'Sítio Boa Vista' }).locator('button').click(); await p.click('#fz-ajudar'); await espera(p, '#fz-recado', 'Você regou');
  caso('regou o vizinho', true);
  await p.click('#fz-voltar'); await p.waitForSelector('[data-aba]');
  await p.click('.fz-sair'); await p.waitForSelector('#fz-entrar'); caso('saiu', true);
  await p.context().close();

  // fazenda grande, com sacas para gastar
  const g = await navegador({ local: '11' });
  await g.goto(SITE + '/fazenda'); await g.waitForTimeout(1100); /* o servidor não aceita duas entradas no mesmo segundo */ await g.click('#entrar-local'); await g.waitForSelector('[data-aba]'); await g.waitForTimeout(900);
  await foto(g, 'fazenda-claro'); caso('fazenda-claro: cabe na tela', await cabe(g));
  { // mapa grande e tela cheia
    const cena = () => g.locator('#fz-cena').boundingBox();
    for (const [w, h, minimo] of [[1280, 720, 0.6], [1536, 760, 0.65], [1920, 1000, 0.7]]) {
      await g.setViewportSize({ width: w, height: h }); await g.waitForTimeout(300);
      const m = await cena(); caso(`mapa grande em ${w}×${h}`, m.width >= w * minimo && m.height >= h * 0.6 && await cabe(g), JSON.stringify(m));
      caso(`painel sem nada cortado em ${w}`, await g.evaluate(() => { const c = document.querySelector('#fz-painel').getBoundingClientRect(); return [...document.querySelectorAll('#fz-painel *')].every((x) => x.getBoundingClientRect().right <= c.right); }));
      await g.locator('#fz-jogo').scrollIntoViewIfNeeded(); await g.evaluate(() => scrollTo(0, document.querySelector('#fz-jogo').getBoundingClientRect().top + scrollY - 76)); await g.click('#fz-ver'); await g.click('#fz-ver'); await g.waitForTimeout(300); await g.screenshot({ path: `/s/faz-grande-${w}.png` });
    }
    await g.setViewportSize({ width: 1536, height: 760 }); await g.click('#fz-cheia'); await g.waitForTimeout(500);
    const m = await cena(); caso('tela cheia: o mapa ocupa quase tudo', m.width > 1080 && m.height > 540, JSON.stringify(m)); await g.screenshot({ path: '/s/faz-cheia.png' });
    await g.keyboard.press('Escape'); caso('Esc sai da tela cheia', await g.evaluate(() => !document.querySelector('.cheia') && getComputedStyle(document.documentElement).overflow !== 'hidden'));
    await g.setViewportSize({ width: 390, height: 844 }); await g.waitForTimeout(300); caso('no celular cabe na largura', await cabe(g)); await g.evaluate(() => scrollTo(0, document.querySelector('#fz-jogo').getBoundingClientRect().top + scrollY - 70)); await g.screenshot({ path: '/s/faz-cel.png' });
    await g.click('#fz-cheia'); await g.waitForTimeout(500); const c = await cena(); caso('tela cheia no celular', c.width > 365 && c.height > 330, JSON.stringify(c)); await g.screenshot({ path: '/s/faz-cel-cheia.png' }); await g.click('#fz-cheia');
    await g.setViewportSize({ width: 1280, height: 900 }); await g.waitForTimeout(300); await g.click('#fz-ver'); await g.click('#fz-ver');
  }
  await g.click('#fz-ver'); await g.waitForTimeout(400); await g.locator('#fz-cena').screenshot({ path: '/s/fazenda-toda.png' });
  await g.click('#fz-tudo-colher'); await espera(g, '#fz-recado', 'Colheu \\d+ sacas'); await g.waitForTimeout(250); await g.locator('#fz-cena').screenshot({ path: '/s/fazenda-colheu.png' });
  await g.click('#fz-ver-vila'); await g.waitForTimeout(500); await g.locator('#fz-cena').screenshot({ path: '/s/vila-ponte.png' }); await g.click('#fz-ver'); await g.click('#fz-ver');
  caso('colher tudo', await g.isDisabled('#fz-tudo-colher'), await g.textContent('#fz-recado'));
  await g.click('[data-aba=construir]'); await g.click('[data-item=ampliar]'); await espera(g, '#fz-recado', 'casa cresceu');
  const nSacas = async () => Number((await g.textContent('#fz-n-sacas')).replace(/\./g, ''));
  const antesPintar = await nSacas();
  await g.click('[data-cor=telhado-2]'); await g.click('[data-cor=parede-4]'); await g.waitForTimeout(400); await foto(g, 'fazenda-construir');
  caso('prova a cor antes de pagar', (await nSacas()) === antesPintar && await g.isVisible('#fz-pintar'));
  await g.click('#fz-pintar'); await espera(g, '#fz-recado', 'Casa pintada'); caso('pintou a casa', (await nSacas()) === antesPintar - 10);
  await g.click('#fz-ver'); await g.click('[data-item=arar]'); const antesArar = await nSacas(); await toca(g, 13, 6); await espera(g, '#fz-recado', 'Lote pronto'); caso('fez o lote 39 onde quis', (await nSacas()) === antesArar - 114, `${antesArar} ${await nSacas()}`);
  await g.context().close();

  for (const [nome, o, url, aba] of [['fazenda-celular', { largura: 390, movel: true, escuro: true }, '/fazenda', 'construir'], ['fazenda-en', { largura: 1100, escuro: true }, '/en/fazenda', 'loja']]) {
    const f = await navegador({ local: '11', ...o });
    await f.goto(SITE + url); await f.waitForTimeout(1100); await f.click('#entrar-local'); await f.waitForSelector('[data-aba]');
    if (o.movel) { // um dedo toca; dois dedos aproximam
      await f.waitForTimeout(500); await f.click('[data-modo=cuidar]'); const [x, y] = await naTela(f, 9, 8); await f.touchscreen.tap(x, y); await f.waitForFunction(() => document.getElementById('fz-recado').textContent.length > 5); caso('toque de dedo no mapa responde', true, await f.textContent('#fz-recado'));
      const larg = async () => { const [a, b] = [await naTela(f, 9, 8), await naTela(f, 10, 8)]; return Math.hypot(a[0] - b[0], a[1] - b[1]); }, d0 = await larg(), cdp = await f.context().newCDPSession(f), c = await f.locator('#fz-cena').boundingBox(), mx = c.x + c.width / 2, my = c.y + c.height / 2;
      const dedos = (k) => [{ x: mx - k, y: my, id: 1 }, { x: mx + k, y: my, id: 2 }];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: dedos(40) }); for (const k of [50, 60, 70]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: dedos(k) }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      caso('dois dedos aproximam', (await larg()) > d0 * 1.3, `${d0} ${await larg()}`); await f.click('#fz-ver'); await f.click('#fz-ver');
    }
    await f.click(`[data-aba=${aba}]`); await f.waitForTimeout(500);
    caso(nome + ': cabe na tela', await cabe(f));
    if (nome === 'fazenda-en') for (const a of ['construir', 'loja', 'sementes', 'cruzar', 'vizinhos', 'loja']) { await f.click(`[data-aba=${a}]`); const x = await f.innerText('main'); caso('inglês sem sobra de português: ' + a, !/sacas|adubo|Loja|Vizinhos|colheitas|descobert|lote|terreno|casa\b|nível|Parede|morro/i.test(x), x); }
    await foto(f, nome); await f.context().close();
  }
}

async function capsula() {
  const p = await navegador({ metamask: B });
  await p.goto(SITE + '/capsula');
  caso('lacrar começa desligado', await p.isDisabled('#cp-lacrar'));
  await p.fill('#cp-para', 'Ana'); await p.fill('#cp-de', 'Vó Lúcia');
  await p.fill('#cp-texto', 'é'.repeat(4600)); caso('avisa carta longa demais', await p.isDisabled('#cp-lacrar') && /passou/.test(await p.textContent('#cp-sobra')));
  const TEXTO = 'Ana,\n\nhoje você aprendeu a andar de bicicleta sem rodinha. Caiu duas vezes, levantou rindo e pediu para ir de novo.\n\nGuarde isso para os dias difíceis. <img src=x onerror=alert(1)> 🌱';
  // ocasiões: trazem data, papel e começo de carta, e não apagam o que foi escrito
  await p.fill('#cp-texto', ''); await p.click('[data-ocasiao=ano]');
  caso('virada do ano: data, papel e modelo', /-12-31$/.test(await p.inputValue('#cp-data')) && /papel-noite/.test(await p.getAttribute('#cp-folha', 'class')) && /virada do ano/.test(await p.inputValue('#cp-texto')));
  caso('modelo sem completar não lacra', await p.isDisabled('#cp-lacrar') && /suas palavras/.test(await p.textContent('#cp-sobra')));
  await foto(p, 'capsula-ano');
  await p.click('[data-ocasiao=aniversario]'); caso('aniversário pede a data', (await p.inputValue('#cp-data')) === '' && /aniversário/.test(await p.textContent('#cp-status')) && /Feliz/.test(await p.inputValue('#cp-texto')));
  await p.click('[data-ocasiao=filho]'); caso('filho: a data fica por conta de quem escreve', (await p.inputValue('#cp-data')) === '' && await p.isDisabled('#cp-lacrar') && /a data/.test(await p.textContent('#cp-falta')));
  await p.fill('#cp-data', await p.getAttribute('#cp-data', 'max')); caso('5 anos: 10.000 GRAO e a data por extenso', /10\.000/.test(await p.textContent('#cp-lacrar')) && /Abre em \d+ de .* de \d{4}, daqui a 1\.82\d dias/.test(await p.textContent('#cp-quando')), await p.textContent('#cp-quando'));
  await p.fill('#cp-texto', TEXTO); await p.click('[data-ocasiao=amor]'); caso('a ocasião não apaga o que foi escrito', (await p.inputValue('#cp-texto')) === TEXTO && /papel-flores letra-mao/.test(await p.getAttribute('#cp-folha', 'class')));
  await foto(p, 'capsula-flores');
  // desenho
  await p.click('#cp-desenhar'); await p.waitForTimeout(700);
  const q = await p.locator('#cp-canvas').boundingBox();
  const risco = async (f) => { await p.mouse.move(q.x + f(0)[0] * q.width, q.y + f(0)[1] * q.height); await p.mouse.down(); for (let i = 1; i <= 40; i++) await p.mouse.move(q.x + f(i / 40)[0] * q.width, q.y + f(i / 40)[1] * q.height); await p.mouse.up(); };
  await p.locator('[name=cp-tinta][value="1"]').click(); await p.locator('[name=cp-traco][value="1"]').click();
  await risco((x) => { const a = x * 2 * Math.PI; return [0.5 + 0.012 * 16 * Math.sin(a) ** 3, 0.45 - 0.024 * (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))]; });
  await p.locator('[name=cp-tinta][value="4"]').click(); await risco((x) => [0.1 + 0.8 * x, 0.93 + 0.03 * Math.sin(x * 20)]); await risco((x) => [0.1 + 0.1 * x, 0.1]);
  await p.click('#cp-desfazer');
  await p.waitForTimeout(100);
  const pintado = (pg, sel) => pg.locator(sel).evaluate((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; });
  const PIXELS = await pintado(p, '#cp-canvas'); caso('desenhou', PIXELS > 5000, PIXELS);
  await p.locator('.cp-cor.azul').click();
  const amanha = await p.evaluate(() => { const d = new Date(document.getElementById('cp-data').min + 'T12:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }); await p.fill('#cp-data', amanha);
  caso('preço no botão', /6\.000/.test(await p.textContent('#cp-lacrar')));
  await foto(p, 'capsula-escrever');
  await p.reload(); caso('o rascunho não se perde', (await p.inputValue('#cp-texto')) === TEXTO);
  await p.waitForTimeout(200); caso('o desenho do rascunho também não', Math.abs(await pintado(p, '#cp-canvas') - PIXELS) < PIXELS * 0.03);
  const pedidos = []; p.on('request', (r) => { if (r.url().includes('/api/')) pedidos.push(r.url() + (r.postData() || '')); });
  await p.click('#cp-lacrar'); await p.waitForSelector('#cp-pagar');
  const url = p.url(), chave = url.split('.').pop();
  await p.click('#cp-pagar'); await p.click('#pg-metamask'); await espera(p, '.pg-aviso', 'em andamento'); caso('na carta, o aviso toma o lugar do botão de pagar', !(await p.locator('#cp-pagar').count()));
  await p.waitForSelector('#cp-link');
  caso('pagou pela carteira e a carta ficou lacrada', (await p.textContent('#cp-link')) === url && /Agora entregue o cartão/.test(await p.textContent('#cp-cartao')));
  caso('o servidor nunca recebeu a chave nem o texto', pedidos.length > 2 && !pedidos.some((x) => x.includes(chave) || /bicicleta|Ana/.test(x)));
  await foto(p, 'capsula-cartao');
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('#cp-agenda')]);
  const ics = fs.readFileSync(await d.path(), 'utf8');
  caso('lembrete da agenda tem o link e linhas curtas', ics.replace(/\r\n /g, '').includes('URL:' + url) && ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75) && /DTSTART:\d{8}T120000Z/.test(ics), ics);
  await p.emulateMedia({ media: 'print' }); await foto(p, 'capsula-impressa'); caso('impresso só com o cartão', !(await p.isVisible('.topo')) && !(await p.isVisible('#cp-copiar')) && await p.isVisible('.cp-qr'));
  await p.emulateMedia({ media: 'screen' });
  await p.goto(SITE + '/capsula'); caso('o cartão fica guardado neste navegador', /Ana/.test(await p.textContent('#cp-lista')));

  // quem recebe, em outro aparelho
  const r = await navegador({ largura: 390, movel: true });
  await r.goto(url); await r.waitForSelector('#cp-conta');
  caso('quem recebe vê o envelope e a contagem, sem o texto', /Para Ana/.test(await r.textContent('#cp-titulo')) && /Vó Lúcia/.test(await r.textContent('#cp-cartao')) && !/bicicleta/.test(await r.content()) && !/Agora entregue/.test(await r.textContent('#cp-cartao')) && await cabe(r));
  await foto(r, 'capsula-recebida');
  await r.goto(SITE + '/capsula#' + '0'.repeat(32) + '.' + chave); await espera(r, '#cp-cartao h1', 'não existe');
  await r.goto(url.replace(chave, 'A'.repeat(43))); await espera(r, '#cp-cartao h1', 'incompleto'); caso('link errado é explicado', true);
  while (!terminouFazenda) await new Promise((x) => setTimeout(x, 200)); // o relógio é o mesmo para as duas telas
  fs.writeFileSync(process.env.HORA_TESTE_ARQ, '90000');
  await r.goto(url); await r.reload(); await r.waitForSelector('#cp-abrir');
  caso('no dia, antes de tocar, ainda não mostra', !/bicicleta/.test(await r.textContent('#cp-cartao')));
  await foto(r, 'capsula-dia');
  await r.click('#cp-abrir'); await r.waitForTimeout(900); await r.screenshot({ path: '/s/abrindo-1.png' }); await r.waitForTimeout(1900); await r.screenshot({ path: '/s/abrindo-2.png' });
  await r.waitForSelector('#cp-lida'); await r.waitForTimeout(6000);
  caso('a carta aberta tem o papel, a letra e o desenho', /papel-flores letra-mao/.test(await r.getAttribute('.cp-aberta', 'class')) && Math.abs(await pintado(r, '#cp-desenho-lido') - PIXELS) < PIXELS * 0.03 && await cabe(r));
  caso('abriu e o texto é igual, sem virar código', (await r.textContent('#cp-lida')) === TEXTO && (await r.locator('#cp-lida img').count()) === 0);
  await foto(r, 'capsula-aberta');
  await r.emulateMedia({ media: 'print' }); await foto(r, 'capsula-aberta-impressa'); await r.emulateMedia({ media: 'screen' });
  await r.click('#cp-responder'); await r.waitForSelector('#cp-form');
  caso('responder troca os nomes', (await r.inputValue('#cp-para')) === 'Vó Lúcia' && (await r.inputValue('#cp-de')) === 'Ana' && await cabe(r));
  await foto(r, 'capsula-responder-celular');
  { // carta antiga (só texto) e carta com papel, letra e desenho estragados: abrem mesmo assim
    const qz = await navegador({ quieto: true, metamask: B }); await qz.goto(SITE + '/capsula');
    for (const [nome, corpo] of [['antiga', { texto: 'carta de antes' }], ['estragada', { texto: 'carta de antes', papel: '"><b>', letra: 7, desenho: 'A'.repeat(50) }]]) {
      const ch = K.novaChave(), dia = new Date(Date.now() + 90000e3 + 2 * 86400e3).toISOString().slice(0, 10);
      const c = await fetch(process.env.API + '/api/capsula', { method: 'POST', body: JSON.stringify({ capa: await K.fechar(ch, 'capa', { para: 'Zé', de: '' }), corpo: await K.fechar(ch, 'corpo', corpo), data: dia, cor: 'verde' }) }).then((x) => x.json());
      const v = { id: c.id, capa: await K.fechar(ch, 'capa', { para: 'Zé', de: '' }), corpo: await K.fechar(ch, 'corpo', corpo), cor: 'verde', situacao: 'aberta', agora: 2, abreEm: 1, preco: 1 };
      await qz.route('**/api/capsula/' + c.id, (x) => x.fulfill({ json: v }));
      await qz.goto(SITE + `/capsula#${c.id}.${ch}`); await qz.click('#cp-abrir'); await qz.waitForSelector('#cp-lida', { timeout: 3000 });
      caso('abre carta ' + nome, (await qz.textContent('#cp-lida')) === 'carta de antes' && (await qz.getAttribute('.cp-aberta', 'class')) === 'cp-folha papel-classico letra-simples cp-aberta' && !(await qz.locator('.cp-aberta canvas').count()) && !(await qz.locator('#cp-responder').count()));
    }
  }
  const e = await navegador({ escuro: true, largura: 1100 }); await e.goto(SITE + '/en/capsula');
  caso('inglês', /Seal and pay 6,000 GRAO|Seal/.test(await e.textContent('#cp-lacrar')) && await cabe(e)); await foto(e, 'capsula-en');
}
/** A carta grátis do dia, para quem não tem carteira nem GRAO: declaração, do começo ao lacre. */
async function gratis() {
  const p = await navegador({ largura: 390, movel: true }); await p.goto(SITE + '/capsula'); await espera(p, '#cp-gratis', 'está disponível');
  await p.click('[data-ocasiao=paquera]');
  caso('declaração: sem data pronta, flores, dica do mistério', (await p.inputValue('#cp-data')) === '' && /papel-flores/.test(await p.getAttribute('#cp-folha', 'class')) && /mistério/.test(await p.textContent('#cp-status')) && /a fim de você/.test(await p.inputValue('#cp-texto')) && await p.isDisabled('#cp-lacrar'));
  await p.fill('#cp-para', 'Rafa'); await p.fill('#cp-texto', 'Oi! Quer tomar um café comigo?'); await p.fill('#cp-de', 'Lu');
  caso('sem data não lacra e diz o que falta', await p.isDisabled('#cp-lacrar') && (await p.textContent('#cp-falta')) === 'Falta preencher: a data.');
  await p.fill('#cp-data', await p.getAttribute('#cp-data', 'min')); caso('hoje: avisa que já dá para ler', /Abre hoje/.test(await p.textContent('#cp-quando')) && !(await p.textContent('#cp-falta')));
  caso('botão grátis', /Lacrar de graça/.test(await p.textContent('#cp-lacrar')) && await cabe(p)); await foto(p, 'capsula-gratis');
  // outra aba já usou a grátis: avisa, mostra o preço e não cobra sozinho
  const outra = await navegador(); await outra.goto(SITE + '/capsula'); await espera(outra, '#cp-gratis', 'está disponível'); await outra.fill('#cp-para', 'X'); await outra.fill('#cp-texto', 'y'); await outra.fill('#cp-data', await outra.getAttribute('#cp-data', 'max'));
  await p.click('#cp-lacrar'); await p.waitForSelector('#cp-link'); caso('grátis, para hoje: quem escreveu recebe o cartão para entregar', /Para Rafa/.test(await p.textContent('#cp-titulo')) && /Agora entregue/.test(await p.textContent('#cp-cartao')) && await p.isVisible('.cp-qr') && await p.isVisible('#cp-abrir') && await cabe(p)); await foto(p, 'capsula-hoje-quem-escreveu');
  await outra.click('#cp-lacrar'); await espera(outra, '#cp-status', 'já foi usada'); caso('grátis já usada: mostra o preço e guarda o texto', /pagar 10\.000/.test(await outra.textContent('#cp-lacrar')) && (await outra.inputValue('#cp-texto')) === 'y' && !outra.url().includes('#') && !(await outra.isDisabled('#cp-lacrar')));
  caso('depois da grátis, oferece ganhar minerando', /A cada 10 blocos/.test(await outra.textContent('#cp-ganhar')) && await outra.isVisible('#cp-ja-minerei')); await foto(outra, 'capsula-gratis-usada');
  { // quem minerou hoje: entra com a carteira do site e manda na hora, sem GRAO sacado
    const m = await navegador({ local: '79', largura: 390, movel: true }); await m.goto(SITE + '/capsula'); await m.fill('#cp-para', 'Tio'); await m.fill('#cp-texto', 'Ganhei minerando.'); await m.fill('#cp-data', await m.getAttribute('#cp-data', 'max'));
    await m.click('#cp-ja-minerei'); await m.click('#entrar-local'); await espera(m, '#cp-ganhar', 'Você tem 2 cartas ganhas'); caso('botão da carta ganha minerando', /ganhei minerando/.test(await m.textContent('#cp-lacrar')) && !(await m.isDisabled('#cp-lacrar')) && await cabe(m)); await foto(m, 'capsula-minerando');
    for (const n of [1, 2]) { await m.click('#cp-lacrar'); await m.waitForSelector('#cp-link'); caso(`carta ganha ${n}: lacrada`, /Para Tio/.test(await m.textContent('#cp-titulo'))); await m.goto(SITE + '/capsula'); await m.waitForTimeout(500); await m.fill('#cp-para', 'Tio'); await m.fill('#cp-texto', 'Outra.'); await m.fill('#cp-data', await m.getAttribute('#cp-data', 'max')); }
    await espera(m, '#cp-ganhar', 'Faltam 5 blocos'); caso('acabaram: mostra o que falta e volta o preço', /pagar 10\.000/.test(await m.textContent('#cp-lacrar')) && await cabe(m)); await foto(m, 'capsula-minerando-falta');
  }
  // quem recebeu abre na hora e responde de graça, mesmo com a grátis do dia já usada nesta conexão
  const link = await p.textContent('#cp-link'), d = await navegador({ largura: 390, movel: true, quieto: true }); await d.goto(link); await d.click('#cp-abrir'); await d.waitForSelector('#cp-lida');
  caso('quem recebeu lê hoje e vê "Responder de graça"', /tomar um café/.test(await d.textContent('#cp-lida')) && /de graça/.test(await d.textContent('#cp-responder')));
  await d.click('#cp-responder'); await espera(d, '#cp-resposta-txt', 'respondendo a Lu'); await d.reload(); await espera(d, '#cp-resposta-txt', 'respondendo a Lu');
  caso('a resposta também pede a data', (await d.inputValue('#cp-data')) === '' && await d.isDisabled('#cp-lacrar'));
  await d.fill('#cp-texto', 'Quero sim!'); await d.fill('#cp-data', await d.getAttribute('#cp-data', 'min')); caso('botão da resposta grátis', /resposta de graça/.test(await d.textContent('#cp-lacrar')) && await cabe(d)); await foto(d, 'capsula-resposta');
  await d.click('#cp-lacrar'); await d.waitForSelector('#cp-link'); const volta = await d.textContent('#cp-link');
  await p.goto(volta); await p.click('#cp-abrir'); await p.waitForSelector('#cp-lida'); caso('a resposta chega; responder de novo já não é grátis', (await p.textContent('#cp-lida')) === 'Quero sim!' && (await p.textContent('#cp-responder')) === 'Responder');
  const d2 = await navegador({ quieto: true }); await d2.goto(link); await d2.click('#cp-abrir'); await d2.waitForSelector('#cp-responder'); caso('a mesma carta não dá duas respostas grátis', (await d2.textContent('#cp-responder')) === 'Responder');
}
/** Quem só tem a carteira do site: sem MetaMask e sem ETH. */
async function semMetaMask() {
  const p = await navegador({ local: '77', largura: 390, movel: true });
  await p.goto(SITE + '/fazenda'); await p.waitForSelector('#entrar-local'); await p.waitForTimeout(2300); await p.click('#entrar-local'); await p.waitForSelector('[data-aba]');
  await p.click('[data-aba=loja]'); await p.click('[data-recarga="100000"]'); await p.waitForSelector('#pg-cancelar');
  caso('saldo pequeno: explica que falta sacar', await p.isDisabled('#pg-navegador') && await p.isDisabled('#pg-metamask') && /30\.000 GRAO.*Precisa de 100\.000/.test(await p.textContent('.pg-opcao')), await p.textContent('.pg-opcao'));
  await p.click('#pg-cancelar'); await p.click('[data-recarga="5000"]'); await p.waitForSelector('#pg-navegador');
  caso('a janelinha cabe no celular', await cabe(p)); await p.screenshot({ path: '/s/pagar-celular.png' });
  await p.click('#pg-navegador'); await espera(p, '#fz-recado', 'Pronto: 5.000 GRAO entraram');
  caso('pagou a fazenda sem MetaMask e sem ETH', true);
  // agora com senha na carteira, pagando uma carta
  await p.goto(SITE + '/carteira'); await p.click('[data-painel="cw-senha"]'); await p.fill('#cw-senha-nova', 'senha-de-teste'); await p.click('#cw-senha-botao'); await espera(p, '#cw-senha-status', 'Senha definida');
  await p.goto(SITE + '/capsula'); await p.fill('#cp-para', 'Bia'); await p.fill('#cp-texto', 'Um abraço do futuro.'); await p.fill('#cp-data', await p.getAttribute('#cp-data', 'min')); await p.click('#cp-lacrar'); await p.click('#cp-pagar');
  await p.waitForSelector('#pg-cancelar'); caso('carteira com senha: a janelinha pede a senha', (await p.locator('#pg-senha').count()) === 1, await p.textContent('dialog'));
  await p.fill('#pg-senha', 'errada'); await p.click('#pg-navegador'); await p.waitForSelector('dialog [role=alert]');
  caso('senha errada pede de novo', /Senha errada/.test(await p.textContent('dialog [role=alert]')));
  await p.screenshot({ path: '/s/pagar-senha.png' });
  await p.fill('#pg-senha', 'senha-de-teste'); await p.click('#pg-navegador'); await p.waitForSelector('#cp-link');
  caso('pagou a carta sem MetaMask, com senha', /Agora entregue o cartão/.test(await p.textContent('#cp-cartao')));
  await p.context().close();
}
let terminouFazenda = false;
await gratis();
const r = await Promise.allSettled([Promise.allSettled([fazenda(), semMetaMask()]).then((l) => { terminouFazenda = true; for (const x of l) if (x.status === 'rejected') throw x.reason; }), capsula()]);
for (const x of r) if (x.status === 'rejected') console.log('FALHOU', x.reason.stack);
caso('nenhum erro no console', !erros.length, erros.join(' | '));
// as queimas do jogo não aparecem como mensagem recusada
const recusadas = await Promise.all([A, B].map((x) => fetch(`${SITE}/api/mensagens?pagador=${x.address}`).then((y) => y.json())));
caso('as queimas não viraram mensagem recusada', recusadas.every((x) => !x.recusadas?.length && !x.mensagens.length), JSON.stringify(recusadas).slice(0, 300));
await b.close();
if (r.some((x) => x.status === 'rejected')) process.exit(1);
console.log(`fazenda e cápsula, telas: ${ok} casos ok`);
