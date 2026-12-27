// Entrar com a carteira (a mesma sessão da Comunidade) nas páginas que jogam ou guardam algo por pessoa.
import { el, t, EN, API, erroTxt, curto } from './util.js';
import { identidade, enderecoLocal, estaTrancada, destrancar } from './identidade.js';
import { mensagemEntrar } from '../../comum/comunidade.js';

const CHAVE = 'grao-comunidade'; // { codigo, conta }
const ler = () => { try { return JSON.parse(localStorage.getItem(CHAVE) || 'null'); } catch { return null; } };
const guardar = (v) => { try { v ? localStorage.setItem(CHAVE, JSON.stringify(v)) : localStorage.removeItem(CHAVE); } catch {} };
export const temSessao = () => Boolean(ler()?.codigo);

const ERROS_EN = [
  [/precisa ter minerado/, 'The wallet must have mined at least one block.'], [/foi bloqueada/, 'This wallet was blocked.'],
  [/assinatura não é dessa/, 'The signature is not from that wallet.'], [/assinatura venceu|pedido repetido/, 'The request expired; try again.'],
  [/senha errada/, 'Wrong password.'], [/entre com a sua carteira/, 'Sign in with your wallet to play.'],
  [/não tem lote aí/, 'There is no plot there.'], [/não há lote vazio/, 'There is no empty plot.'], [/não cabe aí/, 'It does not fit there.'], [/só a partir do nível (\d+)/, (m) => `Only from level ${m[1]}.`], [/máximo que o servidor/, 'The farm reached the most the server can handle.'], [/colha antes/, 'Harvest before moving the plot.'], [/não dá para guardar/, 'That cannot be stored, only moved.'], [/área já é sua/, 'That area is already yours.'], [/descubra (\d+) cafés/, (m) => `Discover ${m[1]} coffees to open this area.`], [/tem essas cores/, 'The house already has those colours.'], [/construa o terreiro/, 'Build the drying yard first.'], [/ainda está secando/, 'The coffee is still drying.'], [/nada pronto para colher|ainda não rendeu/, 'Nothing is ready yet.'], [/precisa de água agora/, 'No plant needs water now.'], [/já tem um$/, 'You already have one.'], [/já tem uma planta/, 'That plot already has a plant.'], [/não tem essa semente/, 'You do not have that seed.'],
  [/não tem planta/, 'There is no growing plant on that plot.'], [/já está pronta/, 'It is ready to harvest.'], [/ainda está molhada/, 'It is still wet.'],
  [/não tem adubo/, 'You have no fertilizer.'], [/ainda não está pronta/, 'It is not ready yet.'], [/dois cafés diferentes/, 'Choose two different coffees.'],
  [/faltam (\d+) sacas/, (m) => `You need ${m[1]} more bags.`], [/faltam (\d+) GRAO/, (m) => `You need ${Number(m[1]).toLocaleString('en-US')} more GRAO on the farm.`],
  [/só quem descobriu/, 'Only the person who discovered it can name it.'], [/já tem nome/, 'This coffee already has a name.'], [/esse nome não pode/, 'That name is not allowed; pick another, 3 to 20 letters.'],
  [/já existe um café/, 'There is already a coffee with that name.'], [/maior tamanho/, 'The house is already at its largest size.'], [/à venda agora/, 'That is not on sale now.'],
  [/ajudou esse vizinho/, 'You already helped this neighbour today.'], [/ajudou bastante/, 'You helped enough for today; come back tomorrow.'], [/já estão molhadas/, 'Their plants are already wet or ready.'], [/5 presentes/, 'You already gave 5 gifts today; come back tomorrow.'],
  [/data de hoje até/, 'Choose a date from today up to 5 years ahead.'], [/carta grátis de hoje já foi/, 'Today\'s free letter was already used on this connection; you can pay with GRAO or come back tomorrow.'], [/não tem carta ganha/, 'You have no letter earned by mining right now; mine more blocks today or pay with GRAO.'], [/resposta grátis dessa carta/, 'The free reply to that letter is no longer available.'], [/entre com a carteira que minerou/, 'Sign in with the wallet that mined.'], [/cartas sem pagamento/, 'Too many unpaid letters; pay for those first or come back tomorrow.'], [/carta não encontrada/, 'Letter not found.'], [/inválida ou longa/, 'The letter is too long.'],
];
export function traduzir(msg) {
  if (!EN) return msg;
  for (const [re, en] of ERROS_EN) { const m = re.exec(msg); if (m) return typeof en === 'function' ? en(m) : en; }
  return erroTxt(msg);
}
/** Chama o servidor com a sessão. Sessão vencida (401) é esquecida. */
export async function chamar(caminho, corpo) {
  const codigo = ler()?.codigo;
  const headers = codigo ? { authorization: 'Bearer ' + codigo } : {};
  if (corpo) headers['content-type'] = 'application/json';
  const r = await fetch(API + caminho, corpo ? { method: 'POST', headers, body: JSON.stringify(corpo) } : { headers });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) guardar(null);
  if (!r.ok) throw Object.assign(new Error(traduzir(j.erro || `erro ${r.status}`)), { status: r.status });
  return j;
}
export async function sair() { await chamar('/api/comunidade/sair', {}).catch(() => {}); guardar(null); }

async function entrarCom(conta, assinar) {
  const quando = Math.floor(Date.now() / 1000);
  const r = await chamar('/api/comunidade/entrar', { conta, quando, assinatura: await assinar(mensagemEntrar(conta, quando)) });
  guardar({ codigo: r.codigo, conta: r.eu.conta });
}
/** Desenha os botões de entrar dentro de `caixa` e chama `depois` quando der certo. */
export function mostrarEntrar(caixa, titulo, depois) {
  const status = el('p', { class: 'g-status ruim', role: 'status' });
  const botoes = (v) => { for (const b of caixa.querySelectorAll('button')) b.disabled = v; };
  const tentar = (f) => async (ev) => {
    ev.preventDefault(); status.textContent = ''; botoes(true);
    try { await f(); await depois(); } catch (e) { status.textContent = e.code === 4001 ? t('Cancelado na carteira.', 'Cancelled in the wallet.') : traduzir(e.message); botoes(false); }
  };
  const opcoes = [], local = enderecoLocal();
  if (local) {
    const rot = t('Senha da carteira deste navegador', 'Password of this browser\'s wallet');
    const senha = estaTrancada() ? el('input', { type: 'password', autocomplete: 'off', placeholder: rot, 'aria-label': rot }) : null;
    opcoes.push(el('form', { class: 'co-opcao', onsubmit: tentar(async () => {
      if (senha && estaTrancada()) await destrancar(senha.value);
      const i = identidade();
      await entrarCom(i.address, (message) => i.signMessage({ message }));
    }) }, ...(senha ? [senha] : []), el('button', { class: 'botao', type: 'submit', id: 'entrar-local' }, t(`Entrar com a carteira deste navegador (${curto(local)})`, `Sign in with this browser's wallet (${curto(local)})`))));
  }
  if (window.ethereum) opcoes.push(el('button', { class: local ? 'botao secundario' : 'botao', type: 'button', id: 'entrar-mm', onclick: tentar(async () => {
    const [conta] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    if (!conta) throw new Error(t('a carteira não informou a conta', 'the wallet did not provide an account'));
    await entrarCom(conta, (msg) => window.ethereum.request({ method: 'personal_sign', params: ['0x' + Array.from(new TextEncoder().encode(msg), (b) => b.toString(16).padStart(2, '0')).join(''), conta] }));
  }) }, t('Entrar com a MetaMask', 'Sign in with MetaMask')));
  caixa.replaceChildren(el('strong', {}, titulo),
    el('p', { class: 'suave' }, t('É a mesma entrada da Comunidade: você só assina uma mensagem, sem gastar nada. Precisa ter minerado pelo menos um bloco.', 'Same sign-in as the Community: you only sign a message, at no cost. You need to have mined at least one block.')),
    ...(opcoes.length ? [el('div', { class: 'botoes' }, ...opcoes)] : [el('a', { class: 'botao', href: (EN ? '/en' : '') + '/minerar' }, t('Começar a minerar', 'Start mining'))]), status);
}
