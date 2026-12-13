// Peças da Comunidade usadas em mais de uma página: nomes das seções e o quadro "Últimas conversas".
import { $, el, t, link, pedir, curto, inteiro } from './util.js';
import { haQuanto } from './ranking-comum.js';

export const NOMES = {
  duvidas: t('Dúvidas', 'Questions'),
  mineracao: t('Mineração', 'Mining'),
  ideias: t('Ideias', 'Ideas'),
  avisos: t('Avisos', 'Announcements'),
};
export const tempo = (s) => (Date.now() / 1000 - s < 60 ? t('agora mesmo', 'just now') : t(`há ${haQuanto(s)}`, `${haQuanto(s)} ago`));
export const nomeDe = (a) => (a ? a.nome || curto(a.conta) : '');
export const respostasTxt = (n) => (n === 0 ? t('sem resposta', 'no replies') : n === 1 ? t('1 resposta', '1 reply') : t(`${inteiro(n)} respostas`, `${inteiro(n)} replies`));
export const urlAssunto = (id) => link('/comunidade') + '?assunto=' + id;

/** Preenche o quadro de conversas da página (se ela tiver um). */
export async function mostrarConversas() {
  const caixa = $('conversas');
  if (!caixa) return;
  try {
    const { lista } = await pedir('/api/comunidade/ultimas?limite=4');
    caixa.replaceChildren(...(lista.length
      ? lista.map((a) => el('a', { class: 'cv-item', href: urlAssunto(a.id) },
        el('span', { class: 'co-secao co-' + a.secao }, NOMES[a.secao]),
        el('strong', {}, a.titulo),
        el('span', { class: 'cv-meta' }, `${nomeDe(a.ultimaDe || a.autor)} · ${tempo(a.ultimoEm)} · ${respostasTxt(a.respostas)}`)))
      : [el('p', { class: 'suave' }, t('Ainda não há conversas. Que tal abrir a primeira?', 'No conversations yet. How about starting the first one?'))]));
    $('conversas-quadro').classList.remove('oculto');
  } catch { /* sem a Comunidade a página segue normal */ }
}
