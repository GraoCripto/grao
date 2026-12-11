import { estado, exploradorEndereco, t } from './util.js';
estado().then((e) => {
  for (const s of document.querySelectorAll('[data-contrato]')) {
    s.textContent = '';
    if (!e.contrato) { s.textContent = t('ainda não publicado', 'not deployed yet'); continue; }
    const url = exploradorEndereco(e.chainId, e.contrato);
    if (url) { const a = document.createElement('a'); a.href = url; a.rel = 'noopener'; a.textContent = e.contrato; s.append(a); }
    else s.textContent = e.contrato;
  }
}).catch(() => {});

// mineração ligada: continua nesta página com a barrinha (js/barra-mineracao.js). Só quem ligou carrega
// o minerador; a página Minerar cuida de si mesma.
try {
  if (localStorage.getItem('grao-minerando') && !/(^|\/)minerar(\.html)?\/?$/.test(location.pathname)) {
    const u = new URL(import.meta.url);
    import(new URL('./barra-mineracao.js' + u.search, u).href).catch(() => {});
  }
} catch {}
