// Mesma prova de trabalho de comum/hasher.js, calculada na placa de vídeo (WebGPU).
//   sha256(desafio[32] || conta[20] || nonce[8, little-endian]) precisa começar com `t` bits zero.
//
// A parte que não depende do nonce é preparada no processador (prepararDesafio) e vai para a
// placa numa lista de números. Cada nonce achado pela placa é conferido de novo no processador
// antes de ir para o servidor: um erro de driver só faria perder shares, nunca mandar share errada.

import { prepararDesafio, K_SHA256 } from './hasher.js';

const MAX_ACHADOS = 1024;
const ITER = 64; // nonces por fio
const FIOS = 256; // fios por grupo
const MAX_GRUPOS = 65535;

const WGSL = /* wgsl */ `
@group(0) @binding(0) var<storage, read> p: array<u32>;
// p: 0-7 estado depois de 13 passos · 8-20 words 0..12 · 21 primeiro lo · 22 hi · 23 t · 24-87 K+W do bloco 2
@group(0) @binding(1) var<storage, read_write> r: array<atomic<u32>>;
// r: 0 quantos achados · 1.. lo de cada achado

var<private> K: array<u32, 64> = array<u32, 64>(${Array.from(K_SHA256, (k) => (k >>> 0) + 'u').join(', ')});

fn rotr(x: u32, n: u32) -> u32 { return (x >> n) | (x << (32u - n)); }
fn bswap(x: u32) -> u32 { return ((x & 0xffu) << 24u) | ((x & 0xff00u) << 8u) | ((x >> 8u) & 0xff00u) | (x >> 24u); }

@compute @workgroup_size(${FIOS})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let t = p[23];
  var w: array<u32, 64>;
  for (var i = 0u; i < 13u; i++) { w[i] = p[8u + i]; }
  w[14] = bswap(p[22]);
  w[15] = 0x80000000u;
  let primeiro = p[21] + gid.x * ${ITER}u;
  for (var k = 0u; k < ${ITER}u; k++) {
    let lo = primeiro + k;
    w[13] = bswap(lo);
    for (var i = 16u; i < 64u; i++) {
      let x = w[i - 15u]; let y = w[i - 2u];
      let s0 = rotr(x, 7u) ^ rotr(x, 18u) ^ (x >> 3u);
      let s1 = rotr(y, 17u) ^ rotr(y, 19u) ^ (y >> 10u);
      w[i] = w[i - 16u] + s0 + w[i - 7u] + s1;
    }
    var a = p[0]; var b = p[1]; var c = p[2]; var d = p[3];
    var e = p[4]; var f = p[5]; var g = p[6]; var h = p[7];
    for (var i = 13u; i < 64u; i++) {
      let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + K[i] + w[i];
      let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) ^ (a & c) ^ (b & c));
      h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
    }
    let s0 = 0x6a09e667u + a; let s1 = 0xbb67ae85u + b; let s2 = 0x3c6ef372u + c; let s3 = 0xa54ff53au + d;
    let s4 = 0x510e527fu + e; let s5 = 0x9b05688cu + f; let s6 = 0x1f83d9abu + g; let s7 = 0x5be0cd19u + h;
    a = s0; b = s1; c = s2; d = s3; e = s4; f = s5; g = s6; h = s7;
    for (var i = 0u; i < 64u; i++) {
      let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + p[24u + i];
      let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) ^ (a & c) ^ (b & c));
      h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
    }
    let h0 = s0 + a;
    let h1 = s1 + b;
    var z = countLeadingZeros(h0);
    if (h0 == 0u) { z = 32u + countLeadingZeros(h1); }
    if (z >= t) {
      let n = atomicAdd(&r[0], 1u);
      if (n < ${MAX_ACHADOS}u) { atomicStore(&r[1u + n], lo); }
    }
  }
}
`;

/**
 * Abre a placa de vídeo. Devolve null se o navegador não tiver WebGPU ou não houver placa.
 * @param {GPU} gpu navigator.gpu
 */
export async function criarHasherGpu(gpu) {
  if (!gpu) return null;
  const adaptador = await gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adaptador) return null;
  const device = await adaptador.requestDevice();
  const modulo = device.createShaderModule({ code: WGSL });
  const info = await modulo.getCompilationInfo?.();
  const erroCompilar = info?.messages?.find((m) => m.type === 'error');
  if (erroCompilar) throw new Error('shader: ' + erroCompilar.message);
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: modulo, entryPoint: 'main' } });

  const tamR = 4 * (1 + MAX_ACHADOS);
  const bufP = device.createBuffer({ size: 4 * 88, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const bufR = device.createBuffer({ size: tamR, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  const bufLer = device.createBuffer({ size: tamR, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const grupo = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: bufP } }, { binding: 1, resource: { buffer: bufR } }] });
  const params = new Uint32Array(88);
  const zero = new Uint32Array(1);

  return {
    device,
    /** nonces testados por chamada com `grupos` grupos */
    porGrupo: FIOS * ITER,
    maxGrupos: MAX_GRUPOS,
    preparar(desafio, conta) {
      const { base, meio, KW2 } = prepararDesafio(desafio, conta);
      for (let i = 0; i < 8; i++) params[i] = meio[i];
      for (let i = 0; i < 13; i++) params[8 + i] = base[i];
      for (let i = 0; i < 64; i++) params[24 + i] = KW2[i];
    },
    /**
     * Testa grupos*FIOS*ITER nonces a partir de (lo, hi); o lo não pode dar a volta no meio.
     * Devolve os lo achados (o hi é o mesmo) e se a lista de achados estourou.
     */
    async buscar(lo, hi, grupos, t) {
      params[21] = lo >>> 0; params[22] = hi >>> 0; params[23] = t;
      device.queue.writeBuffer(bufP, 0, params);
      device.queue.writeBuffer(bufR, 0, zero);
      const enc = device.createCommandEncoder();
      const passo = enc.beginComputePass();
      passo.setPipeline(pipeline);
      passo.setBindGroup(0, grupo);
      passo.dispatchWorkgroups(grupos);
      passo.end();
      enc.copyBufferToBuffer(bufR, 0, bufLer, 0, tamR);
      device.queue.submit([enc.finish()]);
      await bufLer.mapAsync(GPUMapMode.READ);
      const v = new Uint32Array(bufLer.getMappedRange().slice(0));
      bufLer.unmap();
      const n = v[0];
      return { achados: Array.from(v.subarray(1, 1 + Math.min(n, MAX_ACHADOS))), total: n, estourou: n > MAX_ACHADOS };
    },
    destruir() { try { device.destroy(); } catch {} },
  };
}
