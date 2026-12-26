// Abertura da carta: o lacre quebra, a aba levanta e a folha sai do envelope.
import { LACRE } from './fazenda-desenho.js';
const ABA = 'M12 14h376L212 126q-12 8-24 0z';
const BOLA = 'M200 82q18-6 28 8 16 8 10 24 4 18-14 24-12 14-28 6-18 2-24-14-12-14-2-28 4-18 30-20z';
export function envelopeQueAbre(cor) {
  const c = LACRE[cor] || LACRE.vermelho;
  const lacre = `<path d="${BOLA}" fill="${c}"/><circle cx="202" cy="114" r="22" fill="none" stroke="#0003" stroke-width="4"/><ellipse cx="202" cy="114" rx="9" ry="14" transform="rotate(28 202 114)" fill="#fff5"/>`;
  return `<svg class="cp-env cp-env-vivo" viewBox="0 0 400 210" aria-hidden="true"><defs>
<clipPath id="ab-e"><path d="M150 60h56l-10 18 12 14-14 14 14 16-12 16 6 26h-52z"/></clipPath><clipPath id="ab-d"><path d="M206 60h56v104h-60l-6-26 12-16-14-16 14-14-12-14z"/></clipPath></defs>
<rect x="10" y="10" width="380" height="190" rx="8" fill="#c99a62"/>
<path class="ab-aba-tras" d="${ABA}" fill="#c08c52"/>
<g class="ab-folha"><rect x="34" y="20" width="332" height="168" rx="4" fill="#fffdf4" stroke="#eadfc8"/><path d="M62 52h180M62 76h276M62 100h276M62 124h210" stroke="#d8cdbb" stroke-width="5" stroke-linecap="round"/></g>
<path d="M10 14L188 128q12 8 24 0L390 14V192q0 8-8 8H18q-8 0-8-8z" fill="#e9c089"/><path d="M14 196L160 108M386 196L240 108" stroke="#c99a62" stroke-width="4"/>
<g class="ab-aba"><path d="${ABA}" fill="#d8a86c"/><path d="M12 14h376" stroke="#f7dcb2" stroke-width="4"/></g>
<g class="ab-meio ab-esq" clip-path="url(#ab-e)">${lacre}</g><g class="ab-meio ab-dir" clip-path="url(#ab-d)">${lacre}</g></svg>`;
}
/** Faz a animação e termina quando a folha saiu. Um toque pula; quem pediu menos movimento não vê. */
export function abrirEnvelope(caixa) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve();
  return new Promise((ok) => {
    const fim = () => { clearTimeout(r); removeEventListener('pointerdown', fim); ok(); };
    const r = setTimeout(fim, 3300);
    setTimeout(() => addEventListener('pointerdown', fim), 300);
    caixa.classList.add('ab-vai');
  });
}
