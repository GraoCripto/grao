// Página Minerar com a aba escondida: a coordenação fica num worker, então a mineração continua
// mesmo com a página parada (relógios presos, como o Chrome faz com aba minimizada). Roda por testes/rodar-gpu.sh.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const SITE = process.env.SITE || 'http://localhost:3092';
const CONTA = '0x15d34aaf54267db7d7c367839aaf71a00a2c6a65'; // conta 4 do anvil (só um endereço)
const CONTA2 = '0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc';
const dormir = (s) => new Promise((r) => setTimeout(r, s * 1000));
const log = (...a) => console.log(new Date().toLocaleTimeString('pt-BR'), ...a);
const api = (p) => fetch(SITE.replace('localhost', '127.0.0.1') + p).then((r) => r.json());
const BASE = ['--disable-dev-shm-usage', '--host-resolver-rules=MAP localhost 127.0.0.1'];
const COM_GPU = ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-angle=swiftshader'];

// esconde/mostra a aba como o navegador faz ao minimizar
const esconder = (p, h) => p.evaluate((h) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
  document.dispatchEvent(new Event('visibilitychange'));
}, h);

async function abrir(conta, args = [], opcoes = {}) {
  const nav = await chromium.launch({ args: [...BASE, ...args] });
  const ctx = await nav.newContext({ viewport: { width: 1200, height: 1000 }, ...opcoes });
  await ctx.addInitScript((c) => localStorage.setItem('grao.conta', c), conta);
  if (args.length) await ctx.addInitScript(() => {
    for (const P of [self.GPUAdapterInfo && GPUAdapterInfo.prototype, self.GPUAdapter && GPUAdapter.prototype]) if (P) try { Object.defineProperty(P, 'isFallbackAdapter', { get: () => false }); } catch {}
  });
  const p = await ctx.newPage();
  const erros = [];
  p.on('pageerror', (e) => erros.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') erros.push(m.text()); });
  await p.goto(SITE + '/minerar');
  await dormir(2);
  return { nav, p, erros };
}

// ---------------------------------------------------------- 1. computador: continua escondida, e com a página travada
{
  const { nav, p, erros } = await abrir(CONTA);
  assert.equal(await p.locator('#m-fundo').isChecked(), true, 'no computador a opção devia vir ligada');
  await p.click('[data-modo="maximo"]');
  await p.click('#m-iniciar');
  await esconder(p, true);
  await dormir(12);
  const st = await p.locator('#m-status').textContent();
  log('escondida:', st, '|', await p.locator('#m-taxa').textContent());
  assert.match(st, /Minerando/, 'devia continuar minerando com a aba escondida');

  // trava a página (nenhum relógio da página roda) durante um minuto inteiro: o bloco desse minuto
  // só pode ter shares desta conta se a mineração continuou sozinha
  const e0 = await api('/api/estado');
  const alvo = e0.minuto + 1;
  const travar = (e0.segundosRestantes + 63) * 1000;
  log(`travando a página por ${Math.round(travar / 1000)} s; o minuto ${alvo} fica todo dentro`);
  await p.evaluate((ms) => { const fim = Date.now() + ms; while (Date.now() < fim); }, travar);
  await dormir(12); // o bloco do minuto fecha depois do tempo de graça
  const c = await api(`/api/conta/${CONTA}?limite=10`);
  const minutos = c.ultimos.map((u) => u.minuto);
  log('blocos da conta nos minutos', minutos.join(', '));
  assert.ok(minutos.includes(alvo), `sem bloco no minuto ${alvo}, que passou todo com a página travada: a mineração dependia da página`);

  // desligar a opção: escondida passa a pausar; mostrar de novo volta a minerar
  await esconder(p, false);
  await p.click('#m-fundo');
  await esconder(p, true);
  await dormir(3);
  assert.match(await p.locator('#m-status').textContent(), /Pausado/, 'sem a opção, aba escondida devia pausar');
  await esconder(p, false);
  await dormir(3);
  assert.match(await p.locator('#m-status').textContent(), /Minerando/, 'ao mostrar a aba devia voltar');
  // a escolha fica guardada
  await p.click('#m-iniciar'); await dormir(2);
  await p.reload(); await dormir(2);
  assert.equal(await p.locator('#m-fundo').isChecked(), false, 'a escolha devia ficar guardada');
  assert.deepEqual(erros, [], 'erros na página: ' + erros.join(' | '));
  await nav.close();
  log('1. aba escondida e página travada: ok');
}

// ---------------------------------------------------------- 2. placa de vídeo com a aba escondida
{
  const { nav, p, erros } = await abrir(CONTA2, COM_GPU);
  assert.equal(await p.locator('#m-gpu').isChecked(), true);
  await p.click('#m-iniciar');
  await esconder(p, true);
  await dormir(15);
  const st = await p.locator('#m-status').textContent();
  const taxa = await p.locator('#m-taxa').textContent();
  log('placa, escondida:', st, '|', taxa);
  assert.match(st, /Minerando/);
  assert.ok(/\d/.test(taxa));
  await p.click('#m-iniciar'); await dormir(3);
  assert.match(await p.locator('#m-status').textContent(), /Parado/);
  assert.deepEqual(erros, [], 'erros na página: ' + erros.join(' | '));
  await nav.close();
  log('2. placa de vídeo escondida: ok');
}

// ---------------------------------------------------------- 3. celular: opção vem desligada
{
  const { nav, p, erros } = await abrir(CONTA2, [], {
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  });
  assert.equal(await p.locator('#m-fundo').isChecked(), false, 'no celular a opção devia vir desligada');
  await p.locator('#m-fundo-caixa').scrollIntoViewIfNeeded();
  await p.screenshot({ path: '/w/testes/saida/fundo-celular.png' });
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'rolagem lateral no celular');
  assert.deepEqual(erros, [], 'erros na página: ' + erros.join(' | '));
  await nav.close();
  log('3. celular: ok');
}
console.log('fundo-tela: tudo ok');
