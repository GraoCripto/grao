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
