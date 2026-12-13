// Comunidade: lista de assuntos, um assunto com as respostas (?assunto=N) e a entrada com a carteira.
import { $, el, t, EN, API, LOCALE, erroTxt, curto, inteiro } from './util.js';
import { medalhas } from './ranking-comum.js';
import { NOMES, tempo, nomeDe, respostasTxt, urlAssunto } from './conversas.js';
import { identidade, enderecoLocal, estaTrancada, destrancar } from './identidade.js';
import { SECOES, TEXTO_MAX, mensagemEntrar, limparTitulo, limparCorpo } from '../../comum/comunidade.js';

const CHAVE = 'grao-comunidade'; // { codigo, conta } da sessão
const guardar = (v) => { try { v ? localStorage.setItem(CHAVE, JSON.stringify(v)) : localStorage.removeItem(CHAVE); } catch {} };
const sessao = (() => { try { return JSON.parse(localStorage.getItem(CHAVE) || 'null'); } catch { return null; } })();
let codigo = sessao?.codigo || null;
let eu = null;

const ERROS_EN = [
  [/precisa ter minerado/, 'To write, the wallet must have mined at least one block.'],
  [/bloqueada/, 'This wallet was blocked in the Community.'],
  [/espere (\d+) segundos/, (m) => `Wait ${m[1]} seconds before writing again.`],
  [/limite de postagens/, 'You reached today\'s posting limit.'],
  [/já escreveu isso/, 'You already wrote that today.'],
  [/esperando aprovação/, 'You already have texts waiting for approval; please wait.'],
  [/caractere que não pode/, 'The text has a character that is not allowed.'],
  [/título está curto/, 'The title is too short.'],
  [/título está longo/, 'The title is too long.'],
  [/texto está longo/, 'The text is too long.'],
  [/escreva alguma coisa/, 'Write something.'],
  [/assunto está fechado/, 'This topic is closed.'],
  [/assunto não encontrado/, 'Topic not found.'],
  [/texto não encontrado/, 'Text not found.'],
  [/assinatura não é dessa/, 'The signature is not from that wallet.'],
  [/assinatura venceu|pedido repetido/, 'The request expired; try again.'],
  [/entre com a sua carteira/, 'Sign in with your wallet to write.'],
  [/senha errada/, 'Wrong password.'],
];
function traduzir(msg) {
  if (!EN) return msg;
  for (const [re, en] of ERROS_EN) { const m = re.exec(msg); if (m) return typeof en === 'function' ? en(m) : en; }
  return erroTxt(msg);
}

async function chamar(rota, corpo) {
  const headers = codigo ? { authorization: 'Bearer ' + codigo } : {};
  if (corpo) headers['content-type'] = 'application/json';
  const r = await fetch(API + '/api/comunidade' + rota, corpo ? { method: 'POST', headers, body: JSON.stringify(corpo) } : { headers });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) esquecer();
  if (!r.ok) throw new Error(traduzir(j.erro || `erro ${r.status}`));
  return j;
}
function esquecer() { codigo = null; eu = null; guardar(null); mostrarEntrada(); }
function reconhecer(quem) {
  eu = quem;
  if (codigo && !quem) { codigo = null; guardar(null); } // a sessão venceu
  mostrarEntrada();
}

// ------------------------------------------------------------------ entrar
async function entrarCom(conta, assinar) {
  const quando = Math.floor(Date.now() / 1000);
  const assinatura = await assinar(mensagemEntrar(conta, quando));
  const r = await chamar('/entrar', { conta, quando, assinatura });
  codigo = r.codigo;
  guardar({ codigo, conta: r.eu.conta });
  reconhecer(r.eu);
  await abrir();
}
async function entrarMetaMask() {
  const [conta] = await window.ethereum.request({ method: 'eth_requestAccounts' });
  if (!conta) throw new Error(t('a carteira não informou a conta', 'the wallet did not provide an account'));
  await entrarCom(conta, (msg) => window.ethereum.request({ method: 'personal_sign', params: ['0x' + Array.from(new TextEncoder().encode(msg), (b) => b.toString(16).padStart(2, '0')).join(''), conta] }));
}
async function entrarLocal(senha) {
  if (estaTrancada()) await destrancar(senha);
  const i = identidade();
  await entrarCom(i.address, (message) => i.signMessage({ message }));
}

function mostrarEntrada() {
  const c = $('co-entrada');
  $('co-novo').disabled = !eu;
  if (eu) {
    const sair = el('button', { class: 'botao secundario', type: 'button', onclick: async () => { await chamar('/sair', {}).catch(() => {}); esquecer(); abrir(); } }, t('Sair', 'Sign out'));
    c.replaceChildren(el('div', { class: 'co-eu' }, el('span', {}, t('Você está como ', 'You are signed in as '), el('strong', { title: eu.conta }, nomeDe(eu)),
      ...(eu.nome ? [] : [' · ', el('a', { href: (EN ? '/en' : '') + '/apelido' }, t('escolher um apelido', 'pick a nickname'))])), sair));
    if (!eu.criador && $('co-secao').value === 'avisos') $('co-secao').value = 'duvidas';
    montarSecoesDoForm();
    return;
  }
  $('co-form-assunto').classList.add('oculto');
  const status = el('p', { class: 'g-status ruim', role: 'status' });
  const tentar = (f) => async (ev) => {
    ev.preventDefault?.();
    status.textContent = '';
    for (const b of c.querySelectorAll('button')) b.disabled = true;
    try { await f(); } catch (e) {
      status.textContent = e.code === 4001 ? t('Cancelado na carteira.', 'Cancelled in the wallet.') : traduzir(e.message);
      for (const b of c.querySelectorAll('button')) b.disabled = false;
    }
  };
  const opcoes = [];
  const local = enderecoLocal();
  if (local) {
    const senha = estaTrancada() ? el('input', { type: 'password', id: 'co-senha', autocomplete: 'off', placeholder: t('Senha da carteira deste navegador', 'Password of this browser\'s wallet'), 'aria-label': t('Senha da carteira deste navegador', 'Password of this browser\'s wallet') }) : null;
    opcoes.push(el('form', { class: 'co-opcao', onsubmit: tentar(() => entrarLocal(senha?.value || '')) }, ...(senha ? [senha] : []),
      el('button', { class: 'botao', type: 'submit', id: 'co-entrar-local' }, t(`Entrar com a carteira deste navegador (${curto(local)})`, `Sign in with this browser's wallet (${curto(local)})`))));
  }
  if (window.ethereum) opcoes.push(el('button', { class: local ? 'botao secundario' : 'botao', type: 'button', id: 'co-entrar-mm', onclick: tentar(entrarMetaMask) }, t('Entrar com a MetaMask', 'Sign in with MetaMask')));
  const semCarteira = el('p', { class: 'suave' }, t('Não encontrei uma carteira neste navegador. ', 'No wallet found in this browser. '),
    el('a', { href: (EN ? '/en' : '') + '/minerar' }, t('Comece a minerar', 'Start mining')), t(' e volte aqui depois do primeiro bloco.', ' and come back after your first block.'));
  c.replaceChildren(el('div', { class: 'co-entrar' },
    el('div', {}, el('strong', {}, t('Quer participar?', 'Want to join in?')), el('p', { class: 'suave' }, t('Entre com a carteira que minera. Você só assina uma mensagem: não gasta nada e não movimenta GRAO.', 'Sign in with the wallet that mines. You only sign a message: it costs nothing and moves no GRAO.'))),
    el('div', { class: 'co-opcoes' }, ...(opcoes.length ? opcoes : [semCarteira]))), status);
}

// ------------------------------------------------------------------- peças
function quem(a) {
  if (!a) return el('span', { class: 'suave' }, t('[apagado]', '[deleted]'));
  return el('span', { class: 'co-autor' },
    el('strong', { title: a.conta }, nomeDe(a)), ...(a.nome ? [el('span', { class: 'mono g-nome-end' }, curto(a.conta))] : []),
    ...(a.criador ? [el('span', { class: 'co-criador' }, t('Criador', 'Creator'))] : []),
    ...medalhas(a).map((m) => el('span', { class: 'co-medalha', title: `${m.nome}: ${m.dica}` }, m.icone)));
}
const dataCheia = (s) => new Date(s * 1000).toLocaleString(LOCALE, { dateStyle: 'long', timeStyle: 'short' });
const hora = (s) => el('time', { class: 'suave', datetime: new Date(s * 1000).toISOString(), title: dataCheia(s) }, tempo(s));
const etiqueta = (sit) => (sit === 'em-revisao' ? [el('span', { class: 'co-estado' }, t('Esperando aprovação', 'Waiting for approval'))] : sit === 'escondido' ? [el('span', { class: 'co-estado' }, t('Escondido', 'Hidden'))] : []);

/** Só nos textos do criador os endereços https viram link; nos outros ficam como texto. */
function corpo(texto, autor) {
  const p = el('div', { class: 'co-corpo' });
  if (!autor?.criador) { p.textContent = texto; return p; }
  let i = 0;
  for (const m of texto.matchAll(/https:\/\/[^\s<>"']+[^\s<>"'.,;:!?)]/g)) {
    p.append(texto.slice(i, m.index), el('a', { href: m[0], rel: 'noopener' }, m[0]));
    i = m.index + m[0].length;
  }
  p.append(texto.slice(i));
  return p;
}

function acoes(x, ehAssunto, dados) {
  const l = [];
  const botao = (txt, f) => l.push(el('button', { type: 'button', class: 'co-acao', onclick: async (ev) => { ev.target.disabled = true; try { await f(); } catch (e) { alert(e.message); ev.target.disabled = false; } } }, txt));
  if (!eu || x.situacao === 'apagado') return [];
  if (x.autor?.conta === eu.conta) botao(t('Apagar', 'Delete'), async () => {
    if (!confirm(t('Apagar este texto? Não dá para desfazer.', 'Delete this text? This cannot be undone.'))) return abrir();
    await chamar('/apagar', { id: x.id });
    return ehAssunto && !dados.respostas ? ir(null) : abrir();
  });
  if (eu.criador) {
    const agir = (acao) => async () => { await chamar('/moderar', { id: x.id, acao }); await abrir(); };
    if (x.situacao === 'publico') botao(t('Esconder', 'Hide'), agir('esconder')); else botao(t('Aprovar', 'Approve'), agir('aprovar'));
    if (ehAssunto) { botao(dados.fixado ? t('Desafixar', 'Unpin') : t('Fixar', 'Pin'), agir('fixar')); botao(dados.fechado ? t('Reabrir', 'Reopen') : t('Fechar', 'Close'), agir('fechar')); }
    if (x.autor && x.autor.conta !== eu.conta) botao(t('Bloquear carteira', 'Block wallet'), async () => {
      if (!confirm(t('Bloquear esta carteira e esconder tudo o que ela escreveu?', 'Block this wallet and hide everything it wrote?'))) return abrir();
      return agir('bloquear')();
    });
  }
  return l.length ? [el('div', { class: 'co-acoes' }, ...l)] : [];
}

// ------------------------------------------------------------------- lista
const params = () => new URLSearchParams(location.search);
function ir(q) { history.pushState(null, '', location.pathname + (q ? '?' + new URLSearchParams(q) : '')); scrollTo(0, 0); return abrir(); }
const clique = (q) => (ev) => { if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button) return; ev.preventDefault(); ir(q); };

function linha(a) {
  const meta = [quem(a.autor), hora(a.criadoEm)];
  if (a.ultimaDe) meta.push(el('span', { class: 'suave' }, t(`última de ${nomeDe(a.ultimaDe)}, ${tempo(a.ultimoEm)}`, `last by ${nomeDe(a.ultimaDe)}, ${tempo(a.ultimoEm)}`)));
  return el('article', { class: 'co-linha' + (a.fixado ? ' co-fixo' : '') },
    el('div', { class: 'co-linha-texto' },
      el('div', { class: 'co-tags' }, ...(a.fixado ? [el('span', { title: t('Fixado', 'Pinned') }, '📌')] : []), el('span', { class: 'co-secao co-' + a.secao }, NOMES[a.secao]), el('span', { class: 'co-idioma' }, a.idioma.toUpperCase()),
        ...(a.fechado ? [el('span', { class: 'co-estado' }, t('Fechado', 'Closed'))] : []), ...etiqueta(a.situacao)),
      el('h3', {}, el('a', { href: urlAssunto(a.id), onclick: clique({ assunto: a.id }) }, a.titulo || t('[assunto apagado por quem abriu]', '[topic deleted by its author]'))),
      el('div', { class: 'co-meta' }, ...meta)),
    el('div', { class: 'co-respostas', title: respostasTxt(a.respostas) }, el('strong', {}, inteiro(a.respostas)), el('span', {}, a.respostas === 1 ? t('resposta', 'reply') : t('respostas', 'replies'))));
}

async function mostrarLista() {
  const secao = SECOES.includes(params().get('secao')) ? params().get('secao') : '';
  const pagina = Number(params().get('pagina')) || 1;
  const r = await chamar(`?secao=${secao}&pagina=${pagina}`);
  if (params().get('assunto')) return; // a pessoa já abriu um assunto
  reconhecer(r.eu);
  $('co-secoes').replaceChildren(...['', ...SECOES].map((s) => el('button', { type: 'button', 'aria-pressed': String(s === secao), onclick: () => ir(s ? { secao: s } : null) },
    s ? `${NOMES[s]}${r.secoes[s] ? ` ${inteiro(r.secoes[s])}` : ''}` : t('Tudo', 'All'))));
  $('co-topicos').replaceChildren(...(r.topicos.length ? r.topicos.map(linha)
    : [el('div', { class: 'cartao co-vazio' }, el('strong', {}, t('Nenhum assunto aqui ainda.', 'No topics here yet.')), el('p', { class: 'suave' }, t('Abra o primeiro: uma dúvida, uma dica ou uma ideia.', 'Open the first one: a question, a tip or an idea.')))]));
  const q = (n) => ({ ...(secao ? { secao } : {}), pagina: n });
  $('co-paginas').replaceChildren(...(r.paginas > 1 ? [
    ...(pagina > 1 ? [el('button', { class: 'botao secundario', type: 'button', onclick: () => ir(q(pagina - 1)) }, t('← Mais novos', '← Newer'))] : []),
    el('span', { class: 'suave' }, t(`Página ${r.pagina} de ${r.paginas}`, `Page ${r.pagina} of ${r.paginas}`)),
    ...(pagina < r.paginas ? [el('button', { class: 'botao secundario', type: 'button', onclick: () => ir(q(pagina + 1)) }, t('Mais antigos →', 'Older →'))] : []),
  ] : []));
  document.title = t('Comunidade — GRAO', 'Community — GRAO');
}

// ------------------------------------------------------------------ assunto
let rascunho = ''; // o que a pessoa estava escrevendo não se perde quando a página se atualiza
async function mostrarAssunto(id) {
  const caixa = $('co-assunto');
  const a = await chamar('/assunto/' + id).catch((e) => ({ erro: e.message }));
  if (params().get('assunto') !== String(id)) return;
  const voltar = el('a', { class: 'co-voltar', href: location.pathname, onclick: clique(null) }, t('← Todos os assuntos', '← All topics'));
  if (a.erro) { caixa.replaceChildren(voltar, el('div', { class: 'cartao co-vazio' }, a.erro)); if (!codigo) mostrarEntrada(); return; }
  reconhecer(a.eu);
  const titulo = a.titulo || t('[assunto apagado por quem abriu]', '[topic deleted by its author]');
  document.title = `${titulo} — GRAO`;
  const bloco = (x, ehAssunto) => el('article', { class: 'cartao co-post' + (ehAssunto ? ' co-abertura' : '') + (x.situacao !== 'publico' ? ' co-pendente' : ''), id: 'p' + x.id },
    el('div', { class: 'co-meta' }, quem(x.autor), hora(x.criadoEm), ...etiqueta(x.situacao)),
    x.texto === null ? el('p', { class: 'suave' }, t('Texto apagado por quem escreveu.', 'Text deleted by its author.')) : corpo(x.texto, x.autor),
    ...acoes(x, ehAssunto, a));
  const partes = [voltar,
    el('div', { class: 'co-tags' }, el('span', { class: 'co-secao co-' + a.secao }, NOMES[a.secao]), el('span', { class: 'co-idioma' }, a.idioma.toUpperCase()), ...(a.fechado ? [el('span', { class: 'co-estado' }, t('Fechado', 'Closed'))] : [])),
    el('h1', { class: 'co-titulo' }, titulo), bloco(a, true),
    el('h2', {}, respostasTxt(a.respostas).replace(/^./, (c) => c.toUpperCase())), ...a.lista.map((r) => bloco(r, false))];
  if (a.situacao === 'publico' && (!a.fechado || eu?.criador)) {
    if (eu) {
      const campo = el('textarea', { id: 'co-resposta', rows: '4', placeholder: t('Escreva sua resposta', 'Write your reply'), 'aria-label': t('Sua resposta', 'Your reply') });
      campo.value = rascunho;
      const cont = el('div', { class: 'g-contador', id: 'co-resposta-contador' });
      const st = el('p', { class: 'g-status', id: 'co-resposta-status', role: 'status' });
      const b = el('button', { class: 'botao', type: 'submit' }, t('Responder', 'Reply'));
      campo.addEventListener('input', () => { rascunho = campo.value; contar(campo, cont); });
      contar(campo, cont);
      partes.push(el('form', { class: 'cartao co-form', onsubmit: async (ev) => {
        ev.preventDefault();
        b.disabled = true; st.className = 'g-status'; st.textContent = t('Enviando…', 'Sending…');
        try {
          const r = await chamar('/responder', { topico: a.id, texto: campo.value });
          rascunho = '';
          await abrir();
          if (r.emRevisao) avisarRevisao($('co-resposta-status'));
          $('p' + r.id)?.scrollIntoView({ block: 'center' });
        } catch (e) { st.className = 'g-status ruim'; st.textContent = e.message; b.disabled = false; }
      } }, campo, cont, el('div', { class: 'botoes' }, b), st));
    } else partes.push(el('p', { class: 'suave' }, t('Entre com a sua carteira, no quadro acima, para responder.', 'Sign in with your wallet, in the box above, to reply.')));
  } else if (a.fechado) partes.push(el('p', { class: 'suave' }, t('Este assunto foi fechado e não recebe mais respostas.', 'This topic was closed and takes no more replies.')));
  caixa.replaceChildren(...partes);
}
function avisarRevisao(e) {
  if (!e) return;
  e.className = 'g-status';
  e.textContent = t('Recebido! Ele tem link, endereço, número ou assunto que precisa de aprovação. Só você vê por enquanto.', 'Received! It has a link, address, number or subject that needs approval. Only you can see it for now.');
}
function contar(campo, onde) {
  const n = [...campo.value].length;
  onde.textContent = `${inteiro(n)}/${inteiro(TEXTO_MAX)}`;
  onde.classList.toggle('passou', n > TEXTO_MAX);
}

// --------------------------------------------------------------- novo assunto
function montarSecoesDoForm() {
  const s = $('co-secao'), antes = s.value;
  s.replaceChildren(...SECOES.filter((x) => x !== 'avisos' || eu?.criador).map((x) => el('option', { value: x }, NOMES[x])));
  if (antes && [...s.options].some((o) => o.value === antes)) s.value = antes;
}
$('co-novo').onclick = () => {
  const f = $('co-form-assunto');
  f.classList.toggle('oculto');
  if (f.classList.contains('oculto')) return;
  const atual = params().get('secao');
  if (atual && [...$('co-secao').options].some((o) => o.value === atual)) $('co-secao').value = atual;
  $('co-status').textContent = '';
  $('co-titulo').focus();
};
$('co-cancelar').onclick = () => $('co-form-assunto').classList.add('oculto');
$('co-texto').addEventListener('input', () => contar($('co-texto'), $('co-contador')));
contar($('co-texto'), $('co-contador'));
const ERROS_FORM = {
  caractere: t('O texto tem um caractere que não pode ser usado.', 'The text has a character that is not allowed.'),
  'titulo-curto': t('O título está curto demais.', 'The title is too short.'), 'titulo-longo': t('O título está longo demais.', 'The title is too long.'),
  'texto-curto': t('Escreva o texto do assunto.', 'Write the text of the topic.'), 'texto-longo': t('O texto está longo demais.', 'The text is too long.'),
};
$('co-form-assunto').onsubmit = async (ev) => {
  ev.preventDefault();
  const st = $('co-status'), b = ev.target.querySelector('[type=submit]');
  const erro = limparTitulo($('co-titulo').value).erro || limparCorpo($('co-texto').value).erro;
  if (erro) { st.className = 'g-status ruim'; st.textContent = ERROS_FORM[erro]; return; }
  b.disabled = true; st.className = 'g-status'; st.textContent = t('Enviando…', 'Sending…');
  try {
    const r = await chamar('/assunto', { secao: $('co-secao').value, idioma: EN ? 'en' : 'pt', titulo: $('co-titulo').value, texto: $('co-texto').value });
    $('co-titulo').value = ''; $('co-texto').value = '';
    contar($('co-texto'), $('co-contador'));
    st.textContent = '';
    ev.target.classList.add('oculto');
    await ir({ assunto: r.id });
  } catch (e) { st.className = 'g-status ruim'; st.textContent = e.message; } finally { b.disabled = false; }
};

// -------------------------------------------------------------------- página
let mostrando = null;
async function abrir() {
  const id = params().get('assunto');
  if (mostrando !== id) { rascunho = ''; mostrando = id; }
  $('co-lista').classList.toggle('oculto', !!id);
  $('co-quadro').classList.toggle('oculto', !!id);
  $('co-assunto').classList.toggle('oculto', !id);
  try { await (id ? mostrarAssunto(id) : mostrarLista()); } catch (e) {
    (id ? $('co-assunto') : $('co-topicos')).replaceChildren(el('div', { class: 'cartao co-vazio' }, e.message));
  }
}
addEventListener('popstate', abrir);
mostrarEntrada();
abrir();
