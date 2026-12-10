// Página Minerar com a placa de vídeo (WebGPU por software no Chromium), contra um servidor local.
// Roda por testes/rodar-gpu.sh.
import { chromium } from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const SITE = process.env.SITE || 'http://localhost:3092';
const SAIDA = '/w/testes/saida';
fs.mkdirSync(SAIDA, { recursive: true });
const CONTA = '0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc'; // conta 2 do anvil (só um endereço)
const CONTA2 = '0x90f79bf6eb2c4f870365e785982e1f101e93b906';
const dormir = (s) => new Promise((r) => setTimeout(r, s * 1000));
const log = (...a) => console.log(new Date().toLocaleTimeString('pt-BR'), ...a);
const api = (p) => fetch(SITE.replace('localhost', '127.0.0.1') + p).then((r) => r.json());
const COM_GPU = ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-angle=swiftshader'];
const BASE = ['--disable-dev-shm-usage', '--host-resolver-rules=MAP localhost 127.0.0.1'];

async function abrir(args, conta, opcoes = {}) {
  const nav = await chromium.launch({ args: [...BASE, ...args] });
  const ctx = await nav.newContext({ viewport: { width: 1200, height: 1000 }, ...opcoes });
  await ctx.addInitScript((c) => localStorage.setItem('grao.conta', c), conta);
  // a placa por software (SwiftShader) é marcada como "fallback" e o site a ignora; aqui ela faz o papel de placa de verdade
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

// ---------------------------------------------------------- 1. com placa de vídeo
{
  const { nav, p, erros } = await abrir(COM_GPU, CONTA);
  assert.equal(await p.locator('#m-gpu-caixa').isVisible(), true, 'a opção da placa devia aparecer');
  assert.equal(await p.locator('#m-gpu').isChecked(), true, 'no computador a opção devia vir ligada');
  await p.click('[data-modo="maximo"]');
  const desc = await p.locator('#m-modo-desc').textContent();
  assert.match(desc, /Placa de vídeo/);
  await p.click('#m-iniciar');
  log('minerando com a placa de vídeo…');
  await dormir(25);
  const taxa1 = await p.locator('#m-taxa').textContent();
  const shares1 = await p.locator('#m-shares').textContent();
  log('velocidade na tela:', taxa1, '| shares no minuto:', shares1);
  assert.equal(await p.locator('#m-gpu-aviso').isVisible(), false, 'não devia ter caído para o processador');
  await p.screenshot({ path: `${SAIDA}/gpu-minerando.png` });
  // espera um bloco fechar com essa conta
  let bloco = null;
  for (let i = 0; i < 50 && !bloco; i++) {
    await dormir(3);
    const c = await api(`/api/conta/${CONTA}?limite=5`);
    if (c.ultimos && c.ultimos.length) bloco = c.ultimos[0];
  }
  assert.ok(bloco, 'nenhum bloco com shares da placa de vídeo');
  log('bloco', bloco.bloco, 'peso', bloco.peso, 'ganho', bloco.ganho);

  // desligar a placa com a mineração rodando: continua no processador
  await p.click('#m-gpu');
  await dormir(12);
  assert.equal(await p.locator('#m-iniciar').textContent().then((x) => x.includes('Parar')), true, 'devia continuar minerando');
  const desc2 = await p.locator('#m-modo-desc').textContent();
  assert.doesNotMatch(desc2, /Placa de vídeo/);
  log('sem a placa:', await p.locator('#m-taxa').textContent(), '|', desc2);
  // a escolha fica guardada
  await p.reload(); await dormir(2);
  assert.equal(await p.locator('#m-gpu').isChecked(), false, 'a escolha de desligar devia ficar guardada');
  assert.deepEqual(erros, [], 'erros na página: ' + erros.join(' | '));
  await nav.close();
  log('1. placa de vídeo: ok');
}

// ---------------------------------------------------------- 2. navegador sem WebGPU: nada muda
{
  const { nav, p, erros } = await abrir([], CONTA2);
  assert.equal(await p.locator('#m-gpu-caixa').isVisible(), false, 'sem WebGPU a opção não devia aparecer');
  await p.click('#m-iniciar');
  await dormir(15);
  const taxa = await p.locator('#m-taxa').textContent();
  log('só processador:', taxa);
  assert.ok(/\d/.test(taxa) && !/^0\b/.test(taxa), 'devia minerar no processador');
  assert.deepEqual(erros, [], 'erros na página: ' + erros.join(' | '));
  await nav.close();
  log('2. sem WebGPU: ok');
}

// ---------------------------------------------------------- 3. celular com WebGPU: opção aparece desligada
{
  const { nav, p, erros } = await abrir(COM_GPU, CONTA2, {
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  });
  assert.equal(await p.locator('#m-gpu-caixa').isVisible(), true);
  assert.equal(await p.locator('#m-gpu').isChecked(), false, 'no celular a opção devia vir desligada');
  await p.locator('#m-gpu-caixa').scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${SAIDA}/gpu-celular.png` });
  const rolagem = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.equal(rolagem, 0, 'rolagem lateral no celular');
  assert.deepEqual(erros, [], 'erros na página: ' + erros.join(' | '));
  await nav.close();
  log('3. celular: ok');
}
console.log('gpu-tela: tudo ok');
