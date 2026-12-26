// Desenho da carta: traços guardados em poucos bytes (é cifrado junto com o texto, ver capsula.js).
// Quadro de 800 x 400. Cada traço: 1 byte (cor e grossura), 2 bytes (quantos pontos), 4 bytes (primeiro
// ponto) e 2 bytes por ponto seguinte (a diferença para o anterior, de -127 a 127).
export const LARGURA = 800, ALTURA = 400, CORES = 6, GROSSURAS = [4, 9, 20];
export const DESENHO_BYTES_MAX = 6000;

/** Tira os pontos que quase não mudam a linha (Douglas-Peucker). */
export function simplificar(p, folga = 1) {
  if (p.length < 3) return p;
  const fica = new Uint8Array(p.length), pilha = [[0, p.length - 1]];
  fica[0] = fica[p.length - 1] = 1;
  while (pilha.length) {
    const [a, b] = pilha.pop(), dx = p[b][0] - p[a][0], dy = p[b][1] - p[a][1], n = Math.hypot(dx, dy);
    let longe = 0, i = -1;
    for (let k = a + 1; k < b; k++) {
      const d = n ? Math.abs(dy * (p[k][0] - p[a][0]) - dx * (p[k][1] - p[a][1])) / n : Math.hypot(p[k][0] - p[a][0], p[k][1] - p[a][1]);
      if (d > longe) { longe = d; i = k; }
    }
    if (longe > folga) { fica[i] = 1; pilha.push([a, i], [i, b]); }
  }
  return p.filter((_, k) => fica[k]);
}
const limitar = (v, max) => Math.max(0, Math.min(max, Math.round(v)));
/** Pontos inteiros, dentro do quadro e com saltos que cabem em um byte. */
function preparar(pontos) {
  const r = [];
  for (const [px, py] of pontos) {
    const x = limitar(px, LARGURA), y = limitar(py, ALTURA), u = r[r.length - 1];
    if (!u) { r.push([x, y]); continue; }
    if (u[0] === x && u[1] === y) continue;
    const partes = Math.ceil(Math.max(Math.abs(x - u[0]), Math.abs(y - u[1])) / 127);
    for (let i = 1; i <= partes; i++) r.push([Math.round(u[0] + ((x - u[0]) * i) / partes), Math.round(u[1] + ((y - u[1]) * i) / partes)]);
  }
  return r;
}
export const bytesDoTraco = (t) => 5 + 2 * preparar(t.p).length;

export function guardar(tracos) {
  const b = [];
  for (const t of tracos) {
    const p = preparar(t.p);
    if (!p.length) continue;
    b.push((t.c << 4) | t.g, p.length >> 8, p.length & 255, p[0][0] >> 8, p[0][0] & 255, p[0][1] >> 8, p[0][1] & 255);
    for (let i = 1; i < p.length; i++) b.push((p[i][0] - p[i - 1][0]) & 255, (p[i][1] - p[i - 1][1]) & 255);
  }
  let s = ''; for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}
/** Lê um desenho vindo de outra pessoa: qualquer coisa fora do formato vira "sem desenho". */
export function ler(texto) {
  if (typeof texto !== 'string' || texto.length > Math.ceil(DESENHO_BYTES_MAX / 3) * 4 + 8) return [];
  let b; try { b = Uint8Array.from(atob(texto), (c) => c.charCodeAt(0)); } catch { return []; }
  const r = [];
  for (let i = 0; i < b.length;) {
    if (i + 7 > b.length) return [];
    const c = b[i] >> 4, g = b[i] & 15, n = (b[i + 1] << 8) | b[i + 2];
    let x = (b[i + 3] << 8) | b[i + 4], y = (b[i + 5] << 8) | b[i + 6];
    i += 7;
    if (c >= CORES || g >= GROSSURAS.length || !n || i + 2 * (n - 1) > b.length || x > LARGURA || y > ALTURA) return [];
    const p = [[x, y]];
    for (let k = 1; k < n; k++, i += 2) {
      x += (b[i] << 24) >> 24; y += (b[i + 1] << 24) >> 24;
      if (x < 0 || y < 0 || x > LARGURA || y > ALTURA) return [];
      p.push([x, y]);
    }
    r.push({ c, g, p });
  }
  return r;
}
