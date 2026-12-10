// Confere a mineração pela placa de vídeo (comum/hasher-gpu.js) contra o hasher do processador,
// num Chromium com WebGPU por software (SwiftShader). Os nonces achados têm de ser exatamente os mesmos.
//   docker run --rm -v "$PWD":/repo -w /repo/testes mcr.microsoft.com/playwright:v1.62.1-jammy node gpu-hasher.mjs
import { build } from '../node_modules/esbuild/lib/main.js';
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const entrada = `
import { criarHasher, hexParaBytes } from '${path.join(aqui, '../comum/hasher.js')}';
import { criarHasherGpu } from '${path.join(aqui, '../comum/hasher-gpu.js')}';
window.rodar = async () => {
  const gpu = await criarHasherGpu(navigator.gpu);
  if (!gpu) return { erro: 'sem WebGPU' };
  const casos = [];
  const aleatorio = (n) => crypto.getRandomValues(new Uint8Array(n));
  const u32 = () => crypto.getRandomValues(new Uint32Array(1))[0];
  const planos = [
    { t: 8, lo: 0, grupos: 4 },
    { t: 9, lo: 4294967296 - 4 * gpu.porGrupo, grupos: 4 }, // termina bem no fim do lo
    { t: 10, lo: u32() & 0x7fffffff, grupos: 8 },
    { t: 16, lo: 123456789, grupos: 64 },
    { t: 1, lo: 0, grupos: 1 }, // metade dos hashes: a lista de achados estoura (1024)
  ];
  for (let k = 0; k < 12; k++) {
    const d = aleatorio(32), c = aleatorio(20), hi = u32();
    const pl = planos[k % planos.length];
    gpu.preparar(d, c);
    const r = await gpu.buscar(pl.lo, hi, pl.grupos, pl.t);
    const n = pl.grupos * gpu.porGrupo;
    const cpu = criarHasher(d, c).buscar(pl.lo, hi, n, pl.t).achados.map((x) => Number(x & 0xffffffffn));
    const g = [...r.achados].sort((a, b) => a - b);
    const iguais = r.estourou ? (r.total === cpu.length && g.every((x) => cpu.includes(x))) : (g.length === cpu.length && g.every((x, i) => x === cpu[i]));
    casos.push({ t: pl.t, nonces: n, gpu: r.total, cpu: cpu.length, estourou: r.estourou, iguais });
  }
  // velocidade (por software; numa placa de verdade é muito mais)
  gpu.preparar(aleatorio(32), aleatorio(20));
  const t0 = performance.now(); let feitos = 0;
  while (performance.now() - t0 < 3000) { await gpu.buscar(0, 1, 32, 40); feitos += 32 * gpu.porGrupo; }
  const velocidade = Math.round(feitos / ((performance.now() - t0) / 1000));
  gpu.destruir();
  return { casos, velocidade };
};
`;
const r = await build({ stdin: { contents: entrada, resolveDir: aqui, loader: 'js' }, bundle: true, write: false, format: 'iife', logLevel: 'error' });
const codigo = r.outputFiles[0].text;

const nav = await chromium.launch({ args: ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-angle=swiftshader'] });
const pg = await nav.newPage();
pg.on('console', (m) => console.log('[navegador]', m.text()));
// WebGPU só existe em página segura: localhost conta como segura
await pg.route('http://localhost/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><p>teste</p>' }));
await pg.goto('http://localhost/');
await pg.addScriptTag({ content: codigo });
const res = await pg.evaluate(() => window.rodar());
await nav.close();
console.log(JSON.stringify(res, null, 1));
if (res.erro) { console.log('FALHOU:', res.erro); process.exit(1); }
const ruins = res.casos.filter((c) => !c.iguais);
if (ruins.length) { console.log('FALHOU: placa e processador discordam em', ruins.length, 'casos'); process.exit(1); }
console.log(`placa de vídeo confere com o processador em ${res.casos.length} casos (${res.casos.reduce((s, c) => s + c.cpu, 0)} achados); velocidade por software ~${Math.round(res.velocidade / 1e3)} mil hashes/s`);
