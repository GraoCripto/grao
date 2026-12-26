// A janelinha "pagar com": a pessoa confirma e escolhe a carteira. Só desenha; quem paga é queima.js.
import { el, t } from './util.js';

/**
 * opcoes: [{ id, titulo, texto, desligado, senha, link: [url, texto] }]. Devolve { id, senha } ou null (desistiu).
 */
export function escolherPagamento({ pergunta, opcoes, erro }) {
  return new Promise((resolver) => {
    const fechar = (v) => { d.close(); d.remove(); resolver(v); };
    const linhas = opcoes.map((o) => {
      const senha = o.senha && !o.desligado ? el('input', { type: 'password', id: 'pg-senha', autocomplete: 'off', required: '', placeholder: t('Senha desta carteira', 'Password of this wallet'), 'aria-label': t('Senha desta carteira', 'Password of this wallet') }) : null;
      return el('form', { class: 'pg-opcao', onsubmit: (ev) => { ev.preventDefault(); fechar({ id: o.id, senha: senha?.value }); } },
        el('strong', {}, o.titulo), el('p', { class: 'suave' }, o.texto, ...(o.link ? [' ', el('a', { href: o.link[0] }, o.link[1])] : [])), ...(senha ? [senha] : []),
        el('button', { type: 'submit', class: 'botao largo', id: 'pg-' + o.id, ...(o.desligado ? { disabled: '' } : {}) }, t('Pagar com esta', 'Pay with this one')));
    });
    const d = el('dialog', { class: 'pg-janela', 'aria-labelledby': 'pg-pergunta' }, el('h2', { id: 'pg-pergunta' }, pergunta),
      el('p', { class: 'suave' }, t('O GRAO é queimado (destruído) e não volta.', 'The GRAO is burned (destroyed) and does not come back.')), ...(erro ? [el('p', { class: 'g-status ruim', role: 'alert' }, erro)] : []),
      ...linhas, el('button', { type: 'button', class: 'botao secundario largo', id: 'pg-cancelar', onclick: () => fechar(null) }, t('Cancelar', 'Cancel')));
    d.addEventListener('cancel', (ev) => { ev.preventDefault(); fechar(null); });
    document.body.append(d); d.showModal();
  });
}
