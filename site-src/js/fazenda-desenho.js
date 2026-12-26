// Os desenhos da Fazenda (SVG em texto). Só recebe números e códigos de café já conferidos: nenhum texto de
// fora entra aqui.
import { genesDe } from '../../comum/fazenda.js';

export const COR = ['#e02b20', '#f0641e', '#ffc21a', '#b9d12c', '#3faa4e', '#1fb59a', '#2bb8e6', '#3f6fe0', '#6a4fd8', '#a43fd0', '#ff5fa2', '#c4164f'];
const FOLHA = [['#2f8a3a', '#1f6b2d', '#63b84f'], ['#5f9e2e', '#457a1e', '#a5d04a'], ['#1f7f86', '#145b61', '#52b9bd'], ['#7a4aa0', '#573274', '#ab7fd0'], ['#c98a1b', '#99640c', '#f3c552']];
const PONTOS = [[-16, -34], [2, -22], [15, -38], [-4, -50], [20, -20], [-22, -18]];

function fruto([c, f, , p], x, y, r) {
  const cor = COR[c], corpo = [
    `<circle r="${r}" fill="${cor}"/>`,
    `<ellipse rx="${r * 0.78}" ry="${r * 1.22}" fill="${cor}"/>`,
    `<path d="M0 ${-r * 1.4}Q${r * 1.5} ${r * 0.2} 0 ${r * 1.05}Q${-r * 1.5} ${r * 0.2} 0 ${-r * 1.4}z" fill="${cor}"/>`,
    `<path d="M0 ${r * 1.15}C${-r * 2.1} ${-r * 0.3} ${-r * 0.8} ${-r * 1.6} 0 ${-r * 0.55}C${r * 0.8} ${-r * 1.6} ${r * 2.1} ${-r * 0.3} 0 ${r * 1.15}z" fill="${cor}"/>`][f];
  const pinta = ['', `<g fill="#fff"><circle cx="${r * 0.3}" cy="${r * 0.35}" r="${r * 0.2}"/><circle cx="${-r * 0.3}" cy="${r * 0.05}" r="${r * 0.2}"/><circle cx="${r * 0.25}" cy="${-r * 0.4}" r="${r * 0.17}"/></g>`,
    `<path d="M${-r * 0.6} ${-r * 0.1}L${r * 0.55} ${-r * 0.45}M${-r * 0.55} ${r * 0.4}L${r * 0.6} ${r * 0.05}" stroke="#fff" stroke-width="${r * 0.22}"/>`, ''][p];
  const halo = p === 3 ? `<circle r="${r * 1.7}" fill="#fff3a0" opacity=".75"/>` : '';
  return `<g transform="translate(${x} ${y})">${halo}${corpo}${pinta}<circle cx="${-r * 0.35}" cy="${-r * 0.4}" r="${r * 0.24}" fill="#fff" opacity=".6"/></g>`;
}
/** Desenho pequeno de um café (listas e catálogo). */
export function icone(id) {
  const g = genesDe(id), [a, b, c] = FOLHA[g[2]];
  return `<svg class="fz-ico" viewBox="0 0 48 48" aria-hidden="true"><path d="M22 24Q2 24 3 6 22 7 22 24z" fill="${a}"/><path d="M22 24Q12 14 3 6 3 24 22 24z" fill="${b}"/><path d="M26 22Q27 6 44 6 45 22 26 22z" fill="${c}"/>${fruto(g, 17, 32, 9)}${fruto(g, 34, 33, 8)}</svg>`;
}
export const estagio = (g) => (g >= 1 ? 4 : Math.floor(g * 4));
/** Pé de café, com o chão no ponto 0,0. e = fase, de 0 (broto) a 4 (pronto). */
export function planta(id, e) {
  const g = genesDe(id), [a, b, c] = FOLHA[g[2]];
  if (e === 0) return `<ellipse cy="2" rx="13" ry="7" fill="#5a2c17"/><path d="M0 0q-2-9 3-14" stroke="${c}" stroke-width="4" fill="none" stroke-linecap="round"/>`;
  if (e === 1) return `<path d="M0 2v-24" stroke="${b}" stroke-width="5"/><path d="M0-16q-20-2-20-17 18 0 20 17zM0-20q18-2 20-17-18-1-20 17z" fill="${c}"/>`;
  const r = e === 2 ? 20 : 28;
  let s = `<ellipse cx="8" cy="5" rx="32" ry="10" fill="#0003"/><path d="M0 4v-20" stroke="#5a3a1c" stroke-width="7"/><ellipse cy="-30" rx="${r}" ry="${r * 0.82}" fill="${a}"/><path d="M${-r}-30a${r} ${r * 0.82} 0 0 0 ${2 * r} 0q${-r * 0.9} ${r * 0.45} ${-2 * r} 0" fill="${b}"/><ellipse cx="${-r * 0.3}" cy="${-30 - r * 0.35}" rx="${r * 0.42}" ry="${r * 0.26}" fill="${c}"/>`;
  if (e === 3) s += PONTOS.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4.5" fill="#fff"/>`).join('');
  if (e === 4) s += PONTOS.map(([x, y]) => fruto(g, x, y, 6.5)).join('');
  return s;
}

/** Qual das oito está em obra (ou acabou de ficar pronta). */
export const obraAtual = (obras, batida) => (batida ? (obras + 7) % 8 : obras % 8);

// ---------------------------------------------------------------- envelope da Cápsula
export const LACRE = { vermelho: '#c3271b', azul: '#1f6f8b', verde: '#2f7d32', dourado: '#b07a12' };
export const envelope = (cor) => { const c = LACRE[cor] || LACRE.vermelho; return `<svg class="cp-env" viewBox="0 0 400 210" aria-hidden="true"><rect x="10" y="10" width="380" height="190" rx="8" fill="#e9c089"/><path d="M10 196L160 100M390 196L240 100" stroke="#c99a62" stroke-width="4"/><path d="M12 14h376L212 126q-12 8-24 0z" fill="#d8a86c"/><path d="M12 14h376" stroke="#f7dcb2" stroke-width="4"/><path d="M200 82q18-6 28 8 16 8 10 24 4 18-14 24-12 14-28 6-18 2-24-14-12-14-2-28 4-18 30-20z" fill="${c}"/><circle cx="202" cy="114" r="22" fill="none" stroke="#0003" stroke-width="4"/><ellipse cx="202" cy="114" rx="9" ry="14" transform="rotate(28 202 114)" fill="#fff5"/><path d="M196 102q12 10 12 24" stroke="${c}" stroke-width="3" fill="none"/></svg>`; };
