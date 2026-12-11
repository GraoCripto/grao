// Mineração continuando enquanto a pessoa passeia pelo site (barrinha em todas as páginas), com
// servidor local. Roda por testes/rodar-barra.sh. Nada encosta na rede real.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const SITE = process.env.SITE || 'http://localhost:3092';
const CONTA = '0x15d34aaf54267db7d7c367839aaf71a00a2c6a65';
const dormir = (s) => new Promise((r) => setTimeout(r, s * 1000));
const api = (p) => fetch(SITE.replace('localhost', '127.0.0.1') + p).then((r) => r.json());
const BASE = ['--disable-dev-shm-usage', '--host-resolver-rules=MAP localhost 127.0.0.1'];
const COM_GPU = ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-angle=swiftshader'];
let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra ? ' — ' + extra : '')); console.log('ok  ', nome); ok++; };
const erros = [];

async function navegador(args = [], vp = { width: 1200, height: 900 }) {
  const nav = await chromium.launch({ args: [...BASE, ...args] });
  const ctx = await nav.newContext({ viewport: vp });
  await ctx.addInitScript((c) => localStorage.setItem('grao.conta', c), CONTA);
  // conta os envios feitos na saída da página (o Playwright não mostra todos os pedidos de uma página que fechou)
  await ctx.addInitScript(() => {
    const o = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (u, d) => { const r = o(u, d); if (r && /\/api\/shares$/.test(u)) localStorage.setItem('teste-beacons', String(Number(localStorage.getItem('teste-beacons') || 0) + 1)); return r; };
  });
  if (args.length) await ctx.addInitScript(() => {
    for (const P of [self.GPUAdapterInfo && GPUAdapterInfo.prototype, self.GPUAdapter && GPUAdapter.prototype]) if (P) try { Object.defineProperty(P, 'isFallbackAdapter', { get: () => false }); } catch {}
  });
  return { nav, ctx };
}
function vigiar(p, nome) {
  p.on('pageerror', (e) => erros.push(nome + ': ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) erros.push(nome + ' console: ' + m.text()); });
  return p;
}
const texto = (p) => p.locator('#gm-barra .gm-texto').textContent();
const esperarTexto = (p, re, s = 30) => p.waitForFunction((r) => new RegExp(r).test(document.querySelector('#gm-barra .gm-texto')?.textContent || ''), re.source, { timeout: s * 1000 });

// ---------------------------------------------------------- 1. processador: liga na Minerar e passeia
{
  const { nav, ctx } = await navegador();
  const p = vigiar(await ctx.newPage(), 'cpu');
  let barraJs = 0;
  p.on('request', (r) => { if (r.url().includes('barra-mineracao.js')) barraJs++; });
  await p.goto(SITE + '/ranking');
  await dormir(1.5);
  caso('sem mineração ligada: nenhuma barrinha e o minerador nem é baixado', (await p.locator('#gm-barra').count()) === 0 && barraJs === 0);
  await p.goto(SITE + '/minerar');
  await p.waitForSelector('#m-com-conta:not(.oculto)');
  await p.click('[data-modo="maximo"]');
  await p.click('#m-iniciar');
  await p.waitForFunction(() => /Minerando/.test(document.getElementById('m-status').textContent), null, { timeout: 20_000 });
  const lig = await p.evaluate(() => JSON.parse(localStorage.getItem('grao-minerando')));
  caso('ligou na Minerar: o navegador lembra a conta e o ritmo', lig && lig.conta === CONTA && lig.modo === 'maximo', JSON.stringify(lig));

  const e0 = await api('/api/estado');
  const inicioMin = e0.minuto + 1;
  const paginas = ['/ranking', '/livro', '/carteira', '/blocos', '/como-funciona', '/ranking', '/ao-vivo', '/perguntas'];
  const fim = Date.now() + (e0.segundosRestantes + 125) * 1000;
  let i = 0, comBarra = 0, comTaxa = 0;
  while (Date.now() < fim) {
    // clica num link do próprio site, como uma pessoa
    const destino = paginas[i++ % paginas.length];
    await p.evaluate((d) => { const a = document.createElement('a'); a.href = d; document.body.append(a); a.click(); }, destino);
    await p.waitForLoadState('load');
    try { await p.waitForSelector('#gm-barra', { timeout: 5000 }); comBarra++; } catch {}
    try { await esperarTexto(p, /MH\/s|kH\/s|GH\/s/, 12); comTaxa++; } catch {}
    await dormir(4);
  }
  caso(`barrinha em todas as ${i} páginas visitadas`, comBarra === i, `${comBarra}/${i}`);
  caso('a barrinha mostra a velocidade em cada página', comTaxa >= i - 1, `${comTaxa}/${i}`);
  const beacons = Number(await p.evaluate(() => localStorage.getItem('teste-beacons') || 0));
  caso('na troca de página as shares pendentes foram mandadas (sendBeacon)', beacons >= i - 2, `${beacons} envios em ${i} trocas`);
  await dormir(14); // fecha o último bloco
  const c = await api(`/api/conta/${CONTA}?limite=30`);
  const minutos = new Set(c.ultimos.map((u) => u.minuto));
  const esperados = []; for (let m = inicioMin; m < inicioMin + 2; m++) esperados.push(m);
  caso(`passeando por ${i} páginas, a conta ganhou nos minutos ${esperados.join(' e ')} inteiros`, esperados.every((m) => minutos.has(m)), [...minutos].join(','));

  // volta para a Minerar: já está minerando, sem clicar
  await p.goto(SITE + '/minerar');
  await p.waitForFunction(() => /Minerando/.test(document.getElementById('m-status').textContent), null, { timeout: 20_000 });
  caso('de volta à Minerar: continua sozinha, com o botão Parar e o ritmo máximo', /Parar/.test(await p.textContent('#m-iniciar')) && (await p.getAttribute('[data-modo="maximo"]', 'aria-pressed')) === 'true');
  caso('a página Minerar não mostra a barrinha', (await p.locator('#gm-barra').count()) === 0);

  // parar pela barrinha
  await p.goto(SITE + '/livro');
  await p.waitForSelector('#gm-barra');
  await p.screenshot({ path: '/s/barra-livro.png' });
  await p.click('#gm-barra .gm-parar');
  await dormir(1);
  caso('Parar na barrinha: ela some e o navegador esquece', (await p.locator('#gm-barra').count()) === 0 && (await p.evaluate(() => localStorage.getItem('grao-minerando'))) === null);
  await p.goto(SITE + '/ranking');
  await dormir(2);
  caso('depois de parar, a próxima página não minera', (await p.locator('#gm-barra').count()) === 0);
  await p.goto(SITE + '/minerar');
  await dormir(3);
  caso('e a Minerar abre parada', /Minerar/.test(await p.textContent('#m-iniciar')) && /Parado/.test(await p.textContent('#m-status')));
  await nav.close();
}

// ---------------------------------------------------------- 2. duas abas: só uma mina; a outra assume quando a primeira fecha
{
  const { nav, ctx } = await navegador();
  const a = vigiar(await ctx.newPage(), 'aba A');
  await a.goto(SITE + '/minerar');
  await a.waitForSelector('#m-com-conta:not(.oculto)');
  await a.click('#m-iniciar');
  await a.waitForFunction(() => /Minerando/.test(document.getElementById('m-status').textContent), null, { timeout: 20_000 });
  await a.goto(SITE + '/ranking');
  await esperarTexto(a, /Minerando ·/, 20);
  const b = vigiar(await ctx.newPage(), 'aba B');
  await b.goto(SITE + '/livro');
  await esperarTexto(b, /outra aba/, 15);
  caso('segunda aba: não mina junto, mostra "Minerando em outra aba"', true);
  const m = vigiar(await ctx.newPage(), 'aba Minerar');
  await m.goto(SITE + '/minerar');
  await m.waitForFunction(() => /outra aba/.test(document.getElementById('m-status').textContent), null, { timeout: 15_000 });
  caso('a página Minerar numa terceira aba também mostra "em outra aba"', /Parar/.test(await m.textContent('#m-iniciar')));
  await m.click('[data-modo="leve"]');
  await dormir(1.5);
  caso('mudar o ritmo na Minerar chega à aba que está minerando', (await a.evaluate(() => JSON.parse(localStorage.getItem('grao-minerando')).modo)) === 'leve');
  await m.close();
  await a.close();
  await esperarTexto(b, /Minerando ·/, 25);
  caso('a primeira aba fechou: a segunda assume a mineração sozinha', true);
  const a2 = vigiar(await ctx.newPage(), 'aba A2');
  await a2.goto(SITE + '/blocos');
  await esperarTexto(a2, /outra aba/, 15);
  await a2.click('#gm-barra .gm-parar');
  await b.waitForSelector('#gm-barra', { state: 'detached', timeout: 10_000 });
  caso('Parar numa aba para a mineração da outra', (await b.locator('#gm-barra').count()) === 0);
  await nav.close();
}

// ---------------------------------------------------------- 3. placa de vídeo, inglês e celular
{
  const { nav, ctx } = await navegador(COM_GPU);
  const p = vigiar(await ctx.newPage(), 'gpu');
  await p.goto(SITE + '/en/minerar');
  await p.waitForSelector('#m-gpu-caixa:not(.oculto)', { timeout: 20_000 });
  await p.click('#m-iniciar');
  await p.waitForFunction(() => /Mining/.test(document.getElementById('m-status').textContent), null, { timeout: 30_000 });
  await p.goto(SITE + '/en/ranking');
  await esperarTexto(p, /Mining · .*graphics card/, 40);
  caso('placa de vídeo: continua na placa em outra página, em inglês', /graphics card/.test(await texto(p)), await texto(p));
  await p.screenshot({ path: '/s/barra-gpu-en.png' });
  await p.click('#gm-barra .gm-parar');
  await nav.close();
}
{
  const { nav, ctx } = await navegador([], { width: 390, height: 800 });
  const p = vigiar(await ctx.newPage(), 'celular');
  await p.goto(SITE + '/minerar');
  await p.waitForSelector('#m-com-conta:not(.oculto)');
  await p.click('#m-iniciar');
  await dormir(3);
  await p.goto(SITE + '/ranking');
  await esperarTexto(p, /Minerando/, 20);
  const caixa = await p.locator('#gm-barra').boundingBox();
  caso('tela estreita: barrinha cabe na largura, sem rolagem de lado', caixa.x >= 0 && caixa.x + caixa.width <= 390 && (await p.evaluate(() => document.documentElement.scrollWidth)) <= 390, JSON.stringify(caixa));
  await p.screenshot({ path: '/s/barra-celular.png' });
  await nav.close();
}
caso('sem erros de JavaScript', erros.length === 0, erros.join(' | '));
console.log(`\n${ok} casos ok (mineração passeando pelo site)`);
