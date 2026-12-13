import { estado, formatarGrao, inteiro, taxa, t, LOCALE, EN, pedir, $ } from './util.js';
import { mostrarConversas } from './conversas.js';

const MAXIMO = 10_000_000_000; // limite de GRAO, para sempre

// número pequeno com os algarismos que importam (0,0001007); grande com separador (1.234.567)
function numero(v, { sig = 4, max = 0 } = {}) {
  if (v == null || !isFinite(v)) return '—';
  if (Math.abs(v) >= 1) return v.toLocaleString(LOCALE, { maximumFractionDigits: max });
  return v.toLocaleString(LOCALE, { maximumSignificantDigits: sig });
}
// 11.593.754 → "11,59 mi" / "11.59M"
function compacto(v) {
  if (v == null || !isFinite(v)) return '—';
  return v.toLocaleString(LOCALE, { notation: 'compact', maximumFractionDigits: 2 });
}
const simbolo = (moeda) => (moeda === 'BRL' ? 'R$ ' : 'US$ ');
const dinheiro = (v, moeda) => (v == null ? '—' : simbolo(moeda) + numero(v, { max: 2 }));
const pequeno = (v, moeda) => (v == null ? '—' : simbolo(moeda) + numero(v, { sig: 4, max: 2 }));
const escrever = (id, txt) => { const e = $(id); if (e) e.textContent = txt; };

async function atualizarEstado() {
  try {
    const e = await estado(true);
    escrever('i-blocos', inteiro(e.blocos));
    escrever('i-agora', inteiro(e.mineradoresAgora));
    const ex = $('i-agora-extra');
    if (ex) {
      const p = document.createElement('span');
      p.className = 'ao-vivo';
      ex.replaceChildren(p, t(`${inteiro(e.mineradores24h)} nas últimas 24 horas`, `${inteiro(e.mineradores24h)} in the last 24 hours`));
    }
    escrever('i-recompensa', formatarGrao(e.proximaRecompensa, 0));
    escrever('i-velocidade', taxa(e.hashrateAgora));
    const minerado = Number(BigInt(e.emitidoPelaCurva) / 10n ** 18n);
    escrever('i-emitido', compacto(minerado));
    const pct = (minerado / MAXIMO) * 100;
    const b = $('i-barra');
    if (b) b.style.width = Math.max(pct, 0.5) + '%';
    escrever('i-emitido-extra', t(`${numero(pct, { sig: 2 })}% dos 10 bilhões`, `${numero(pct, { sig: 2 })}% of the 10 billion`));
  } catch {}
}

async function atualizarMercado() {
  let m;
  try { m = await pedir('/api/mercado'); } catch { return; }
  const moeda = EN ? 'USD' : 'BRL';
  const preco = EN ? m.precoUsd : m.precoBrl;
  const mercado = EN ? m.valorDeMercadoUsd : m.valorDeMercadoBrl;
  escrever('p-valor', preco != null ? pequeno(preco, moeda) : m.precoEth != null ? numero(m.precoEth) + ' ETH' : '—');
  const partes = [];
  if (!EN && m.precoUsd != null) partes.push('≈ ' + pequeno(m.precoUsd, 'USD'));
  if (m.precoEth != null) partes.push(numero(m.precoEth, { sig: 3 }) + ' ETH');
  escrever('p-sub', partes.length ? partes.join(' · ') : t('sem preço na pool agora', 'no pool price right now'));
  escrever('p-milhao', preco != null ? dinheiro(preco * 1e6, moeda) : '—');
  escrever('p-por-eth', m.graoPorEth ? numero(Math.round(m.graoPorEth)) + ' GRAO' : '—');
  escrever('p-na-pool', numero(Math.round(m.naPool)) + ' GRAO');
  for (const id of ['p-negociar', 'n-negociar']) { const a = $(id); if (a) a.href = m.linkTroca; }
  const pool = $('p-pool');
  if (pool) pool.href = m.linkPool;

  escrever('i-mercado', mercado != null ? dinheiro(mercado, moeda) : '—');
  escrever('i-mercado-extra', t('em circulação × preço da pool', 'in circulation × pool price'));
  escrever('i-circulacao', compacto(m.emCirculacao));
  escrever('i-circulacao-extra', t('já sacado para carteiras e para a pool', 'withdrawn to wallets and the pool'));
  escrever('i-carteiras', inteiro(m.carteiras));
  escrever('i-carteiras-extra', t(`${numero(m.queimado)} GRAO queimados · ${inteiro(m.trocas)} trocas na pool`, `${numero(m.queimado)} GRAO burned · ${inteiro(m.trocas)} pool trades`));
}

atualizarEstado();
atualizarMercado();
mostrarConversas();
setInterval(atualizarEstado, 15000);
setInterval(atualizarMercado, 60000);
