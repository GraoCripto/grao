// Card "Situação dos registros": o que está em vigor, o próximo a valer e a fila dos 500 blocos.
// Usado na Transparência e no Ao vivo; a página só precisa ter os elementos t-epoca, t-proximo e t-fila.
import { $, el, inteiro, formatarGrao, exploradorTx, t, LOCALE } from './util.js';

/** e = resposta de /api/estado */
export function desenharRegistros(e) {
  const dataHora = (t) => new Date(t * 1000).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  if (e.epoca) {
    $('t-epoca').textContent = '#' + e.epoca.numero;
    const url = exploradorTx(e.chainId, e.epoca.tx);
    $('t-epoca-info').replaceChildren(
      el('div', {}, `${inteiro(e.epoca.blocos)} ${e.epoca.blocos === 1 ? t('bloco', 'block') : t('blocos', 'blocks')} · ${formatarGrao(e.epoca.distribuido, 0)} GRAO`),
      el('div', { class: 'suave' }, t('valendo desde ', 'valid since ') + dataHora(e.epoca.validaEm), ...(url ? [' · ', el('a', { href: url, rel: 'noopener' }, t('ver transação', 'view transaction'))] : [])),
    );
  } else {
    $('t-epoca').textContent = t('nenhum', 'none');
    $('t-epoca-info').replaceChildren(el('div', { class: 'suave' }, t('Ainda não há registro valendo.', 'No registration is valid yet.')));
  }
  // a fila: registros propostos que ainda esperam os 500 blocos. O próximo a valer fica em destaque ao
  // lado do que está em vigor; os outros, numa tabela de uma linha cada (de hora em hora, são uns 9)
  const fila = [...(e.propostas || (e.proposta ? [e.proposta] : []))].sort((a, b) => a.numero - b.numero);
  const agora = Date.now() / 1000;
  const faltaTxt = (p) => {
    const s = Math.max(0, p.validaEm - agora);
    if (s < 60) return t('agora', 'now');
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
  };
  const numeroReg = (p) => {
    const url = exploradorTx(e.chainId, p.tx);
    return url ? el('a', { href: url, rel: 'noopener', title: t('ver a proposta na rede', 'view the proposal on the network') }, '#' + p.numero) : '#' + p.numero;
  };
  // no celular o dia some (a hora e o que falta bastam) para a linha caber
  const diaEHora = (unix) => { const [dia, h] = dataHora(unix).split(', '); return h ? [el('span', { class: 't-dia' }, dia + ', '), h] : [dia]; };
  const [prox, ...resto] = fila;
  $('t-proximo').classList.toggle('oculto', !prox);
  if (prox) {
    const total = Math.max(1, prox.validaEm - (prox.criadaEm || prox.validaEm - 30000));
    const feito = Math.min(1, Math.max(0, (agora - (prox.validaEm - total)) / total));
    $('t-proximo').replaceChildren(
      el('div', { class: 'rotulo' }, t('Próximo a valer', 'Next to become valid')),
      el('div', { class: 't-prox-linha' }, el('strong', {}, numeroReg(prox)), el('span', {}, prox.validaEm - agora < 60 ? t('agora', 'now') : t('em ', 'in ') + faltaTxt(prox))),
      el('div', { class: 'av-barra', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(feito * 100)), 'aria-label': t(`Espera do registro ${prox.numero}`, `Waiting period of registration ${prox.numero}`) },
        el('div', { class: 'av-barra-cheia', style: `width:${(feito * 100).toFixed(1)}%` })),
      el('div', { class: 't-reg-info' }, `${inteiro(prox.blocos)} ${t('blocos', 'blocks')} · ${formatarGrao(prox.distribuido, 0)} GRAO`, el('div', { class: 'suave' }, t('vale em ', 'valid at ') + dataHora(prox.validaEm))),
    );
  }
  $('t-fila-titulo').textContent = resto.length
    ? t(`Depois dele, mais ${inteiro(resto.length)} esperando os 500 blocos`, `After it, ${inteiro(resto.length)} more waiting for the 500 blocks`)
    : t('Esperando os 500 blocos', 'Waiting for the 500 blocks');
  $('t-fila').replaceChildren(resto.length
    ? el('table', { class: 't-fila-tabela' },
      el('thead', {}, el('tr', {}, el('th', {}, t('Registro', 'Number')), el('th', { class: 'dir t-col-blocos' }, t('Blocos', 'Blocks')), el('th', { class: 'dir' }, 'GRAO'), el('th', { class: 'dir' }, t('Vale em', 'Valid at')), el('th', { class: 'dir' }, t('Falta', 'Left')))),
      el('tbody', {}, ...resto.map((p) => el('tr', {},
        el('td', {}, numeroReg(p)), el('td', { class: 'dir t-col-blocos' }, inteiro(p.blocos)), el('td', { class: 'dir' }, formatarGrao(p.distribuido, 0)),
        el('td', { class: 'dir' }, ...diaEHora(p.validaEm)), el('td', { class: 'dir' }, faltaTxt(p))))))
    : el('p', { class: 't-reg-info suave' }, prox ? t('Nenhum outro registro esperando agora.', 'No other registration waiting right now.') : t('Nenhum registro esperando agora.', 'No registration waiting right now.')));
}
