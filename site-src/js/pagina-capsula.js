// Cápsula do tempo. Duas telas no mesmo endereço: escrever (/capsula) e o cartão (/capsula#<carta>.<chave>).
// A chave fica depois do "#": o navegador não a manda para o servidor.
import qrcode from 'qrcode-generator';
import { $, el, t, EN, LOCALE, inteiro } from './util.js';
import { chamar, temSessao, mostrarEntrar } from './entrada.js';
import { queimar, motivo, andamento, esquecer, avisoAndamento } from './queima.js';
import { envelope } from './fazenda-desenho.js';
import * as K from '../../comum/capsula.js';
import * as D from '../../comum/desenho.js';
import { criarPrancheta, mostrar, tintas } from './capsula-desenho.js';
import { envelopeQueAbre, abrirEnvelope } from './capsula-abertura.js';
import { OCASIOES, ehModelo } from './capsula-ocasioes.js';

const GUARDADOS = 'grao-capsulas', RASCUNHO = 'grao-capsula-rascunho';
const lerLista = () => { try { const l = JSON.parse(localStorage.getItem(GUARDADOS) || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };
const gravar = (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const linkDe = (id, chave) => `${location.origin}${EN ? '/en' : ''}/capsula#${id}.${chave}`;
const dataTxt = (unix) => new Date(unix * 1000).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo' });
const html = (tag, props, codigo) => { const e = el(tag, props); e.innerHTML = codigo; return e; };
const dizer = (id) => (txt, ruim = false) => { $(id).textContent = txt; $(id).className = 'g-status' + (ruim ? ' ruim' : ''); };
function falta(s) {
  if (s <= 0) return t('Já pode abrir', 'Ready to open');
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? t(`${inteiro(d)} ${d === 1 ? 'dia' : 'dias'} e ${h} h`, `${inteiro(d)} ${d === 1 ? 'day' : 'days'} and ${h} h`) : t(`${h} h ${m} min ${s % 60} s`, `${h} h ${m} min ${s % 60} s`);
}

// ------------------------------------------------------------------ escrever
const F = { para: $('cp-para'), de: $('cp-de'), texto: $('cp-texto'), data: $('cp-data') };
const marcado = (nome) => document.querySelector(`[name=${nome}]:checked`).value, cor = () => marcado('cp-cor');
const marcar = (nome, valor, lista) => { const i = document.querySelector(`[name=${nome}][value="${lista.includes(valor) ? valor : lista[0]}"]`); if (i) i.checked = true; };
const classeDaFolha = (papel, letra) => `cp-folha papel-${K.PAPEIS.includes(papel) ? papel : 'classico'} letra-${K.LETRAS.includes(letra) ? letra : 'simples'}`;
const prancheta = criarPrancheta($('cp-canvas'), () => previa());
function verPrancheta(aberta) {
  $('cp-desenho').classList.toggle('oculto', !aberta); $('cp-ferramentas').classList.toggle('oculto', !aberta); $('cp-desenhar').classList.toggle('oculto', aberta);
}
const diaMais = (dias) => new Date(Date.now() + dias * 86400e3 - 3 * 3600e3).toISOString().slice(0, 10);
const hojeUnix = () => K.diaParaUnix(diaMais(0));
const preco = () => { const u = K.diaParaUnix(F.data.value); return u && K.precoDaCarta(u, Date.now() / 1000); };
const sobra = () => K.TEXTO_BYTES_MAX - new TextEncoder().encode(F.texto.value).length;
let resposta = null; // respondendo a uma carta: { id, para }; a primeira resposta é grátis
let dataDaOcasiao = null;
let gratis = false; // o servidor diz se esta conexão ainda tem a carta grátis de hoje
let ganhas = null; // { blocos, usadas, tem }: cartas ganhas minerando hoje, para quem entrou com a carteira
async function verGratis() {
  const r = await chamar('/api/capsula').catch(() => ({}));
  gratis = r.gratis === true; ganhas = r.minerando || null; previa(); desenharGanhar();
}
const usaGanha = () => !resposta && !gratis && ganhas?.tem > 0;
/** Quadro abaixo da carta: depois da grátis do dia, dá para ganhar outra minerando, sem esperar o saque. */
let entrando = false;
function desenharGanhar() {
  const c = $('cp-ganhar'), minerar = el('a', { class: 'botao secundario pequeno', href: (EN ? '/en' : '') + '/minerar' }, t('Ir minerar', 'Go mine'));
  c.classList.toggle('oculto', gratis || Boolean(resposta));
  if (entrando) return; // a pessoa está digitando a senha: não apaga
  const N = K.BLOCOS_POR_CARTA, MAX = K.CARTAS_MINERANDO_DIA;
  const regra = t(`A cada ${N} blocos que você minera no dia, ganha uma carta na hora (até ${MAX} por dia). O GRAO continua todo seu, e a sua carta fica guardada neste navegador enquanto você minera.`, `Every ${N} blocks you mine in a day earn you one letter right away (up to ${MAX} a day). You keep all your GRAO, and your letter stays saved in this browser while you mine.`);
  if (!ganhas) {
    const caixa = el('div', {});
    c.replaceChildren(el('strong', {}, t('Quer mandar outra sem pagar? Minere.', 'Want to send another one without paying? Mine.')), el('p', {}, regra), el('div', { class: 'botoes' }, minerar,
      el('button', { type: 'button', class: 'botao secundario pequeno', id: 'cp-ja-minerei', onclick: () => { entrando = true; mostrarEntrar(caixa, t('Entre com a carteira que minerou', 'Sign in with the wallet that mined'), async () => { entrando = false; await verGratis(); }); } }, t('Já minerei hoje', 'I already mined today'))), caixa);
    return;
  }
  const feitas = Math.min(MAX, Math.floor(ganhas.blocos / N)), noTeto = ganhas.usadas >= MAX, falta = N - (ganhas.blocos % N);
  const blocosTxt = t(`Você minerou ${inteiro(ganhas.blocos)} ${ganhas.blocos === 1 ? 'bloco' : 'blocos'} hoje.`, `You mined ${inteiro(ganhas.blocos)} ${ganhas.blocos === 1 ? 'block' : 'blocks'} today.`);
  if (ganhas.tem) c.replaceChildren(el('strong', {}, t(`Você tem ${ganhas.tem} ${ganhas.tem === 1 ? 'carta ganha' : 'cartas ganhas'} minerando.`, `You have ${ganhas.tem} ${ganhas.tem === 1 ? 'letter' : 'letters'} earned by mining.`)), el('p', {}, blocosTxt + ' ' + t('Vale até a meia-noite de Brasília.', 'Valid until midnight, Brasília time.')));
  else if (noTeto || feitas > ganhas.usadas) c.replaceChildren(el('strong', {}, t('As cartas ganhas minerando acabaram por hoje.', 'No more letters earned by mining for today.')), el('p', {}, t('Amanhã tem mais. Hoje ainda dá para pagar com GRAO.', 'There are more tomorrow. Today you can still pay with GRAO.')));
  else c.replaceChildren(el('strong', {}, t(`${falta === 1 ? 'Falta 1 bloco' : `Faltam ${falta} blocos`} para ganhar outra carta.`, `${falta} more ${falta === 1 ? 'block' : 'blocks'} to earn another letter.`)), el('progress', { max: String(N), value: String(ganhas.blocos % N), 'aria-label': t('Blocos para a próxima carta', 'Blocks to the next letter') }), el('p', {}, blocosTxt + ' ' + regra), el('div', { class: 'botoes' }, minerar));
}
// quem deixa a página aberta minerando vê a contagem andar
setInterval(() => { if (!document.hidden && !gratis && temSessao() && !$('cp-escrever').classList.contains('oculto')) verGratis(); }, 60_000);
function previa() {
  const p = preco(), s = sobra(), papel = marcado('cp-papel'), letra = marcado('cp-letra'), soModelo = ehModelo(F.texto.value), tracos = prancheta.tracos();
  $('cp-lacrar').textContent = resposta && p ? t('Enviar a resposta de graça', 'Send the reply for free') : p && gratis ? t('Lacrar de graça', 'Seal for free') : p && usaGanha() ? t('Lacrar com a carta que ganhei minerando', 'Seal with the letter I earned by mining') : p ? t(`Lacrar e pagar ${inteiro(p)} GRAO`, `Seal and pay ${inteiro(p)} GRAO`) : t('Lacrar', 'Seal');
  const u = K.diaParaUnix(F.data.value), dias = u && Math.round((u - hojeUnix()) / 86400);
  $('cp-quando').textContent = !p ? (F.data.value ? t('Essa data não serve. Escolha de hoje até 5 anos.', 'That date does not work. Choose from today up to 5 years.') : t('Obrigatório. De hoje até 5 anos.', 'Required. From today up to 5 years.'))
    : dias ? t(`Abre em ${dataTxt(u)}, daqui a ${inteiro(dias)} ${dias === 1 ? 'dia' : 'dias'}.`, `Opens on ${dataTxt(u)}, ${inteiro(dias)} ${dias === 1 ? 'day' : 'days'} from now.`) : t('Abre hoje: quem receber o cartão já pode ler.', 'Opens today: whoever gets the card can read it right away.');
  $('cp-quando').classList.toggle('escolhida', Boolean(p));
  const falta = [!F.para.value.trim() && t('para quem é', 'who it is for'), (!F.texto.value.trim() || soModelo) && t('a carta', 'the letter'), !p && t('a data', 'the date')].filter(Boolean);
  $('cp-falta').textContent = falta.length ? t('Falta preencher: ', 'Still missing: ') + falta.join(', ') + '.' : '';
  $('cp-resposta').classList.toggle('oculto', !resposta);
  if (resposta) $('cp-resposta-txt').textContent = t(`Você está respondendo a ${resposta.para}. Esta resposta é grátis.`, `You are replying to ${resposta.para}. This reply is free.`);
  $('cp-gratis').classList.toggle('oculto', Boolean(resposta));
  $('cp-ganhar').classList.toggle('oculto', gratis || Boolean(resposta));
  $('cp-gratis').textContent = usaGanha() ? '' : gratis ? t('Sua carta grátis de hoje está disponível. As próximas você ganha minerando ou paga com GRAO.', 'Your free letter for today is available. You earn the next ones by mining, or pay with GRAO.') : t('A carta grátis de hoje já foi usada nesta conexão. Esta é paga com GRAO; amanhã tem outra grátis.', 'Today\'s free letter was already used on this connection. This one is paid with GRAO; there is another free one tomorrow.');
  $('cp-lacrar').disabled = !p || s < 0 || !F.para.value.trim() || !F.texto.value.trim() || soModelo;
  $('cp-sobra').textContent = s < 0 ? t('A carta passou do tamanho.', 'The letter is too long.') : soModelo ? t('Complete a carta com as suas palavras para poder lacrar.', 'Complete the letter in your own words before sealing it.') : s < 1500 ? t(`Cabem mais ${inteiro(s)} letras.`, `${inteiro(s)} letters left.`) : '';
  $('cp-folha').className = classeDaFolha(papel, letra);
  prancheta.papel(papel);
  document.querySelectorAll('[name=cp-tinta]').forEach((i, k) => i.style.setProperty('--lacre', tintas(papel)[k]));
  $('cp-tinta').textContent = prancheta.tinta() < 40 ? t(`Resta ${prancheta.tinta()}% de tinta`, `${prancheta.tinta()}% ink left`) : '';
  $('cp-desfazer').disabled = $('cp-limpar').disabled = !tracos.length;
  $('cp-previa').innerHTML = envelope(cor());
  $('cp-previa-para').textContent = F.para.value.trim() ? t('Para ', 'To ') + F.para.value.trim() : '';
  gravar(RASCUNHO, F.texto.value || F.para.value || tracos.length || resposta ? { resposta, para: F.para.value, de: F.de.value, texto: F.texto.value, dia: F.data.value, cor: cor(), papel, letra, desenho: D.guardar(tracos) } : null);
}
$('cp-form').addEventListener('input', previa);
$('cp-sem-resposta').addEventListener('click', () => { resposta = null; previa(); });
$('cp-desenhar').addEventListener('click', () => { verPrancheta(true); $('cp-canvas').scrollIntoView({ block: 'center', behavior: 'smooth' }); });
$('cp-desfazer').addEventListener('click', () => prancheta.desfazer());
$('cp-limpar').addEventListener('click', () => { prancheta.limpar(); verPrancheta(false); });
document.querySelectorAll('[name=cp-tinta]').forEach((i) => i.addEventListener('change', () => prancheta.cor(+i.value)));
document.querySelectorAll('[name=cp-traco]').forEach((i) => i.addEventListener('change', () => prancheta.grossura(+i.value)));
// uma ocasião traz a data, o papel e um começo de carta; nunca apaga o que a pessoa já escreveu
document.querySelectorAll('[data-ocasiao]').forEach((b) => b.addEventListener('click', () => {
  const o = OCASIOES[b.dataset.ocasiao], agora = diaMais(0);
  if (!F.texto.value.trim() || ehModelo(F.texto.value)) F.texto.value = o.texto;
  if (o.para && !F.para.value.trim()) F.para.value = o.para;
  else if (!o.para && F.para.value === OCASIOES.mim.para) F.para.value = '';
  if (o.dia) F.data.value = dataDaOcasiao = o.dia(+agora.slice(0, 4), diaMais);
  else if (F.data.value === dataDaOcasiao) F.data.value = dataDaOcasiao = '';
  marcar('cp-papel', o.papel, K.PAPEIS); marcar('cp-letra', o.letra, K.LETRAS); marcar('cp-cor', o.cor, K.CORES);
  document.querySelectorAll('[data-ocasiao]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  dizer('cp-status')(''); previa();
  if (o.dica) dizer('cp-status')(o.dica);
  const alvo = F.para.value.trim() ? F.texto : F.para; alvo.focus({ preventScroll: true }); alvo.scrollIntoView({ block: 'center', behavior: 'smooth' });
}));
$('cp-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const st = dizer('cp-status');
  $('cp-lacrar').disabled = true;
  try {
    // sem lugar para guardar o cartão, a chave se perderia: melhor parar antes de criar a carta
    if (!gravar(GUARDADOS, lerLista())) throw new Error(t('este navegador não deixa guardar o cartão (janela anônima?). Nada foi pago.', 'this browser does not allow storing the card (private window?). Nothing was paid.'));
    const chave = K.novaChave(), de = F.de.value.trim(), para = F.para.value.trim();
    const r = await chamar('/api/capsula', { capa: await K.fechar(chave, 'capa', { para, de }), corpo: await K.fechar(chave, 'corpo', { texto: F.texto.value.trim(), papel: marcado('cp-papel'), letra: marcado('cp-letra'), ...(prancheta.tracos().length ? { desenho: D.guardar(prancheta.tracos()) } : {}) }), data: F.data.value, cor: cor(), ...(resposta ? { resposta: resposta.id } : usaGanha() ? { ganha: true } : { gratis }) });
    // o cartão é guardado antes de pagar: assim ninguém paga por uma carta cuja chave se perdeu
    if (!gravar(GUARDADOS, [{ id: r.id, chave, para, abreEm: r.abreEm }, ...lerLista()].slice(0, 200))) throw new Error(t('este navegador não deixa guardar o cartão (janela anônima?). Nada foi pago.', 'this browser does not allow storing the card (private window?). Nothing was paid.'));
    F.texto.value = F.para.value = F.data.value = ''; resposta = null; prancheta.por([]); verPrancheta(false); gravar(RASCUNHO, null); st('');
    location.hash = `${r.id}.${chave}`;
  } catch (e) { if (e.status === 409 || e.status === 401) { resposta = null; await verGratis(); } else previa(); st(e.message, true); }
});

function desenharGuardados() {
  const l = lerLista();
  $('cp-guardados').classList.toggle('oculto', !l.length);
  $('cp-lista').replaceChildren(...l.map((c) => el('li', {}, el('span', {}, el('strong', {}, t('Para ', 'To ') + c.para), el('small', { class: 'suave' }, t('abre em ', 'opens on ') + dataTxt(c.abreEm))), el('a', { class: 'botao secundario pequeno', href: `#${c.id}.${c.chave}` }, t('Ver o cartão', 'See the card')))));
}

// ------------------------------------------------------------------ cartão e leitura
let relogio = null, atual = null, aberturaPedida = false;
async function mostrarCartao(c) {
  const caixa = $('cp-cartao');
  clearInterval(relogio); atual = c.id;
  caixa.replaceChildren(el('p', { class: 'suave' }, t('Buscando a carta…', 'Looking for the letter…')));
  let v, capa;
  try { v = await chamar('/api/capsula/' + c.id); } catch (e) {
    caixa.replaceChildren(el('h1', {}, e.status === 404 ? t('Essa carta não existe', 'This letter does not exist') : t('Não deu para buscar a carta', 'Could not get the letter')), el('p', {}, e.status === 404 ? t('Confira se o link está completo. Cartas que não foram pagas em 7 dias são apagadas.', 'Check that the link is complete. Letters not paid within 7 days are deleted.') : e.message), el('a', { class: 'botao', href: '#' }, t('Escrever uma carta', 'Write a letter')));
    return;
  }
  if (atual !== c.id) return;
  try { capa = await K.abrir(c.chave, 'capa', v.capa); } catch {
    caixa.replaceChildren(el('h1', {}, t('O link está incompleto', 'The link is incomplete')), el('p', {}, t('A parte final do link é a chave da carta, e ela não confere. Peça o cartão de novo a quem escreveu.', 'The last part of the link is the key to the letter, and it does not match. Ask the writer for the card again.'))); return;
  }
  const minha = lerLista().some((x) => x.id === c.id), para = String(capa.para || ''), de = String(capa.de || '');
  const env = html('div', { class: 'cp-envelope' }, envelope(v.cor)), aberta = v.situacao === 'aberta';
  const titulo = el('h1', { id: 'cp-titulo' }, t('Para ', 'To ') + para);

  // o cartão para entregar: link, QR Code e botões
  const url = linkDe(c.id, c.chave), q = qrcode(0, 'M'); q.addData(url); q.make();
  const copiar = el('button', { type: 'button', class: aberta ? 'botao secundario' : 'botao', id: 'cp-copiar', onclick: async () => { try { await navigator.clipboard.writeText(url); copiar.textContent = t('Copiado!', 'Copied!'); } catch { copiar.textContent = t('Copie o link acima', 'Copy the link above'); } } }, t('Copiar o link', 'Copy the link'));
  const convite = aberta ? t(`${para}, tem uma carta para você. Ela já pode ser aberta.`, `${para}, there is a letter for you. It can be opened now.`)
    : t(`${para}, tem uma carta para você. Ela abre em ${dataTxt(v.abreEm)}. Guarde este cartão: sem ele, ninguém consegue ler.`, `${para}, there is a letter for you. It opens on ${dataTxt(v.abreEm)}. Keep this card: without it, nobody can read it.`);
  const qr = [html('div', { class: 'cp-qr', role: 'img', 'aria-label': 'QR Code' }, q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })), el('p', { class: 'mono cp-link', id: 'cp-link' }, url), el('p', { class: 'cp-so-impresso' }, convite)];
  const entregar = [copiar, ...(navigator.share ? [el('button', { type: 'button', class: 'botao secundario', onclick: () => navigator.share({ text: convite, url }).catch(() => {}) }, t('Enviar', 'Share'))] : []),
    el('button', { type: 'button', class: 'botao secundario', id: 'cp-imprimir', onclick: () => print() }, t('Imprimir o cartão', 'Print the card'))];

  if (aberta) {
    if (!aberturaPedida) {
      const fechado = html('div', { class: 'cp-envelope' }, envelopeQueAbre(v.cor));
      caixa.replaceChildren(fechado, titulo, el('p', { class: 'lead' }, (de ? t(`${de} escreveu uma carta para você. `, `${de} wrote you a letter. `) : '') + t('Ela já pode ser aberta.', 'It can be opened now.')),
        el('button', { type: 'button', class: 'botao botao-grande', id: 'cp-abrir', onclick: async (ev) => {
          ev.currentTarget.disabled = true; caixa.classList.add('cp-abrindo'); scrollTo({ top: 0, behavior: 'smooth' });
          await abrirEnvelope(fechado); caixa.classList.remove('cp-abrindo');
          if (atual === c.id) { aberturaPedida = true; mostrarCartao(c); }
        } }, t('Abrir a carta', 'Open the letter')),
        // quem escreveu ainda precisa entregar o cartão
        ...(minha ? [el('div', { class: 'aviso cp-nao-imprime' }, el('strong', {}, t('Agora entregue o cartão.', 'Now hand over the card.')), ' ', t(`Mande o link para ${para}: quem tem o link já pode ler a carta.`, `Send the link to ${para}: whoever has the link can already read the letter.`)), el('div', { class: 'cp-impresso' }, ...qr), el('div', { class: 'botoes cp-nao-imprime' }, ...entregar), el('a', { class: 'cp-nao-imprime', href: '#' }, t('Escrever outra carta', 'Write another letter'))] : []));
      return;
    }
    const { texto, papel, letra, desenho } = await K.abrir(c.chave, 'corpo', v.corpo), tracos = D.ler(desenho);
    const quadro = tracos.length ? el('canvas', { class: 'cp-desenho', id: 'cp-desenho-lido', role: 'img', 'aria-label': de ? t('Desenho de ', 'Drawing by ') + de : t('Desenho', 'Drawing') }) : null;
    caixa.replaceChildren(titulo, el('div', { class: classeDaFolha(papel, letra) + ' cp-aberta' }, el('div', { id: 'cp-lida' }, String(texto)), ...(quadro ? [quadro] : []), ...(de ? [el('p', { class: 'cp-assina' }, de)] : [])),
      el('div', { class: 'botoes cp-nao-imprime' }, de && !minha
        ? el('button', { type: 'button', class: 'botao', id: 'cp-responder', onclick: () => { resposta = v.respostaGratis ? { id: c.id, para: de.slice(0, K.PARA_MAX) } : null; F.para.value = de.slice(0, K.PARA_MAX); F.de.value = para.slice(0, K.DE_MAX); previa(); location.hash = ''; F.texto.focus(); } }, v.respostaGratis ? t('Responder de graça', 'Reply for free') : t('Responder', 'Reply'))
        : el('a', { class: 'botao', href: '#' }, t('Escrever uma carta', 'Write a letter')), el('button', { type: 'button', class: 'botao secundario', onclick: () => print() }, t('Imprimir', 'Print'))));
    if (quadro) mostrar(quadro, tracos, papel, !matchMedia('(prefers-reduced-motion: reduce)').matches);
    return;
  }

  if (v.situacao === 'esperando-pagamento') {
    const status = el('p', { class: 'g-status', id: 'cp-pagar-status', role: 'status' });
    const conta = (txt, ruim = false) => { status.textContent = txt; status.className = 'g-status' + (ruim ? ' ruim' : ''); };
    const devido = v.preco - v.pago;
    let pagando = false;
    const b = el('button', { type: 'button', class: 'botao botao-grande', id: 'cp-pagar', onclick: async () => {
      if (pagando) return;
      pagando = true; b.disabled = true;
      try { if (!await queimar({ grao: devido, ref: v.ref, antes: v.pago, dizer: (x) => { conta(x); acompanhar(); }, pergunta: t(`Queimar ${inteiro(devido)} GRAO para lacrar esta carta até ${dataTxt(v.abreEm)}?`, `Burn ${inteiro(devido)} GRAO to seal this letter until ${dataTxt(v.abreEm)}?`) })) conta(''); } catch (e) { conta(motivo(e), true); }
      pagando = false; b.disabled = false; acompanhar();
    } }, t(`Pagar ${inteiro(devido)} GRAO e lacrar`, `Pay ${inteiro(devido)} GRAO and seal`));
    // com um pagamento em andamento, o aviso fica no lugar do botão (mesmo depois de recarregar a página)
    const lugar = el('div', {}, b);
    function acompanhar() { lugar.replaceChildren(andamento(v.ref) ? avisoAndamento(v.ref, { aqui: pagando, liberar: () => { conta(''); acompanhar(); } }) : b); }
    const espiar = async () => {
      if (atual !== c.id || !lugar.isConnected) return;
      if (andamento(v.ref)) {
        const n = await chamar('/api/capsula/' + c.id).catch(() => null);
        if (atual !== c.id || !lugar.isConnected) return;
        if (n && (n.situacao !== 'esperando-pagamento' || n.pago > andamento(v.ref)?.antes)) { esquecer(v.ref); return void mostrarCartao(c); }
      }
      setTimeout(espiar, 4000);
    };
    setTimeout(espiar, 1000); acompanhar();
    caixa.replaceChildren(env, titulo, el('p', { class: 'lead' }, t(`Falta pagar para lacrar. Ela abre em ${dataTxt(v.abreEm)}.`, `Payment is needed to seal it. It opens on ${dataTxt(v.abreEm)}.`)), lugar, status,
      el('p', { class: 'suave' }, t('O GRAO é queimado (destruído). Dá para pagar com a carteira deste site, sem taxa, ou com a MetaMask. Sem pagamento, a carta é apagada em 7 dias.', 'The GRAO is burned (destroyed). You can pay with this site\'s wallet, with no fee, or with MetaMask. Without payment, the letter is deleted in 7 days.')), el('a', { href: '#' }, t('Voltar', 'Back')));
    return;
  }

  // lacrada: envelope com a contagem e, para quem escreveu (ou quem quiser guardar), o cartão
  const conta = el('p', { class: 'cp-conta', id: 'cp-conta' }), t0 = performance.now();
  const andar = () => { const s = Math.ceil(v.abreEm - v.agora - (performance.now() - t0) / 1000); conta.textContent = falta(s); if (s <= 0) { clearInterval(relogio); setTimeout(() => mostrarCartao(c), 1500); } };
  andar(); relogio = setInterval(andar, 1000);
  caixa.replaceChildren(...(minha ? [el('div', { class: 'aviso cp-nao-imprime' }, el('strong', {}, t('Carta lacrada. Agora entregue o cartão.', 'Letter sealed. Now hand over the card.')), ' ', t('Mande o link ou imprima o cartão, e guarde uma cópia. A chave da carta só existe nele: se todos os cartões se perderem, a carta também se perde, e nem nós conseguimos abrir.', 'Send the link or print the card, and keep a copy. The key to the letter exists only there: if every card is lost, so is the letter, and not even we can open it.'))] : []),
    el('div', { class: 'cp-impresso' }, env, titulo, el('p', { class: 'lead' }, (de ? t(`${de} escreveu uma carta para você. `, `${de} wrote you a letter. `) : '') + t(`Ela abre em ${dataTxt(v.abreEm)}.`, `It opens on ${dataTxt(v.abreEm)}.`)), conta, ...qr),
    el('div', { class: 'botoes cp-nao-imprime' }, ...entregar,
      el('button', { type: 'button', class: 'botao secundario', id: 'cp-agenda', onclick: () => agenda(v, convite, url) }, t('Pôr na agenda', 'Add to calendar'))),
    el('p', { class: 'suave cp-nao-imprime' }, t('"Pôr na agenda" baixa um lembrete para o dia, com o link, que serve no celular e no computador.', '"Add to calendar" downloads a reminder for the day, with the link, for phone or computer.')), el('a', { class: 'cp-nao-imprime', href: '#' }, t('Escrever outra carta', 'Write another letter')));
}
/** Lembrete para o dia (arquivo .ics, feito aqui no navegador). */
function agenda(v, texto, url) {
  const z = (u) => new Date(u * 1000).toISOString().replace(/[-:]|\.\d+/g, ''), esc = (s) => s.replace(/[\\;,]/g, '\\$&').replace(/\s+/g, ' ');
  const inicio = v.abreEm + 9 * 3600; // 9 h de Brasília
  // linhas de no máximo 75 bytes, como o formato pede
  const dobra = (l) => { let s = '', n = 0; for (const ch of l) { const b = new TextEncoder().encode(ch).length; if (n + b > 73) { s += '\r\n '; n = 1; } s += ch; n += b; } return s; };
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Grao//Capsula//PT', 'BEGIN:VEVENT', `UID:${v.id}@graocripto.com.br`, `DTSTAMP:${z(v.agora)}`, `DTSTART:${z(inicio)}`, `DTEND:${z(inicio + 1800)}`, `SUMMARY:${esc(t('Abrir a carta da Cápsula do tempo', 'Open the Time capsule letter'))}`, `DESCRIPTION:${esc(texto + ' ' + url)}`, `URL:${url}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:GRAO', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].map(dobra).join('\r\n') + '\r\n';
  const a = el('a', { href: URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })), download: t('carta', 'letter') + '.ics' });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function rota() {
  const c = K.lerCartao(location.hash);
  aberturaPedida = false; clearInterval(relogio); atual = null;
  $('cp-escrever').classList.toggle('oculto', Boolean(c)); $('cp-cartao').classList.toggle('oculto', !c);
  if (c) mostrarCartao(c); else { desenharGuardados(); previa(); verGratis(); }
  scrollTo(0, 0);
}
{
  let r = null; try { r = JSON.parse(localStorage.getItem(RASCUNHO) || 'null'); } catch {}
  F.data.min = diaMais(0); F.data.max = diaMais(Math.floor(K.ANOS_MAX * 365.25));
  F.data.value = r?.dia || ''; // sem data pronta: a pessoa precisa escolher
  if (/^[0-9a-f]{32}$/.test(r?.resposta?.id || '')) resposta = { id: r.resposta.id, para: String(r.resposta.para || '') };
  if (r) { F.para.value = r.para || ''; F.de.value = r.de || ''; F.texto.value = r.texto || ''; marcar('cp-cor', r.cor, K.CORES); marcar('cp-papel', r.papel, K.PAPEIS); marcar('cp-letra', r.letra, K.LETRAS); const d = D.ler(r.desenho); if (d.length) { prancheta.por(d); verPrancheta(true); } }
}
addEventListener('hashchange', rota);
rota();
