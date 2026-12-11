// Mensagem no bloco: escreve, queima GRAO pela carteira e mostra as mensagens gravadas.
import { createPublicClient, custom, parseAbi } from 'viem';
import { $, pedir, estado, formatarGrao, inteiro, el, curto, exploradorTx, t, link } from './util.js';
import { limparTexto, dadosDaMensagem, precisaRevisao, comAgenda, MAX_CARACTERES } from '../../comum/mensagem.js';

const abi = parseAbi(['function balanceOf(address) view returns (uint256)']);
const REDES = {
  8453: { chainId: '0x2105', chainName: 'Base', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://mainnet.base.org'], blockExplorerUrls: ['https://basescan.org'] },
  84532: { chainId: '0x14a34', chainName: 'Base Sepolia', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://sepolia.base.org'], blockExplorerUrls: ['https://sepolia.basescan.org'] },
};
const ERROS = {
  vazio: ['Escreva alguma coisa.', 'Write something.'],
  caractere: ['Tem um caractere invisível ou de controle no texto. Tire e tente de novo.', 'The text has an invisible or control character. Remove it and try again.'],
  longo: [`Passou de ${MAX_CARACTERES} caracteres.`, `More than ${MAX_CARACTERES} characters.`],
  'sem-texto': ['a transação não tinha o texto', 'the transaction had no text'],
  ref: ['o texto não bate com o código do pagamento', 'the text does not match the payment code'],
  'abaixo-do-preco': ['pagou menos que o preço', 'paid less than the price'],
  utf8: ['texto com bytes inválidos', 'text with invalid bytes'],
  'nao-normalizado': ['texto fora do padrão (espaços ou caracteres)', 'text not in the standard form (spaces or characters)'],
};
const erroTexto = (c) => (ERROS[c] ? t(...ERROS[c]) : c);

let resumo = null;

// ---- bloco escolhido (opcional): para onde a mensagem vai, pela mesma regra do servidor (mensagens.js blocoPara)
function blocoPedido() {
  const v = $('g-bloco').value.trim();
  if (!v) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= 1 && n <= 999_999_999 ? n : NaN;
}
function destino(pedido) {
  const ocupados = new Set(resumo.ocupados || []);
  const ok = pedido && pedido > resumo.ultimoBloco && pedido <= resumo.ultimoBloco + resumo.agendaMaxBlocos;
  let b = ok ? pedido : resumo.ultimoBloco + 1;
  while (ocupados.has(b)) b++;
  return { bloco: b, valeOPedido: ok };
}
function avisoBloco() {
  const a = $('g-bloco-aviso');
  a.classList.remove('alerta');
  if (!resumo) { a.textContent = ''; return; }
  const p = blocoPedido();
  if (p === null) { a.textContent = ''; return; }
  if (Number.isNaN(p)) { a.textContent = t('Número de bloco inválido.', 'Invalid block number.'); a.classList.add('alerta'); return; }
  const d = destino(p);
  // quanto tempo falta (um bloco por minuto)
  const min = p - resumo.ultimoBloco;
  const quando = min < 90 ? t(`daqui a uns ${inteiro(min)} min`, `in about ${inteiro(min)} min`) : min < 2880 ? t(`daqui a umas ${inteiro(Math.round(min / 60))} h`, `in about ${inteiro(Math.round(min / 60))} h`) : t(`daqui a uns ${inteiro(Math.round(min / 1440))} dias`, `in about ${inteiro(Math.round(min / 1440))} days`);
  if (!d.valeOPedido) {
    a.classList.add('alerta');
    a.textContent = p <= resumo.ultimoBloco
      ? t(`O bloco #${inteiro(p)} já saiu. A mensagem iria para o #${inteiro(d.bloco)}.`, `Block #${inteiro(p)} has already been mined. The message would go to #${inteiro(d.bloco)}.`)
      : t(`Longe demais: dá para escolher até o bloco #${inteiro(resumo.ultimoBloco + resumo.agendaMaxBlocos)} (um ano).`, `Too far: you can choose up to block #${inteiro(resumo.ultimoBloco + resumo.agendaMaxBlocos)} (one year).`);
  } else if (d.bloco !== p) {
    a.classList.add('alerta');
    a.textContent = t(`O bloco #${inteiro(p)} já tem mensagem reservada. A sua iria para o #${inteiro(d.bloco)}.`, `Block #${inteiro(p)} already has a reserved message. Yours would go to #${inteiro(d.bloco)}.`);
  } else {
    a.textContent = t(`Livre! O bloco #${inteiro(p)} sai ${quando}. A mensagem fica reservada para ele.`, `Free! Block #${inteiro(p)} comes out ${quando}. The message is reserved for it.`);
  }
}

let carteira = null; // { conta, leitor }
let saldo = null;

function item(m) {
  const url = exploradorTx(resumo.chainId, m.tx);
  return el('div', { class: 'g-item' },
    m.emRevisao
      ? el('p', { class: 'g-oculta' }, t('Mensagem esperando aprovação do moderador (tem link, número ou endereço).', 'Message waiting for the moderator\'s approval (it has a link, number or address).'))
      : m.oculta
      ? el('p', { class: 'g-oculta' }, t('Mensagem escondida pelo moderador (o GRAO continua queimado).', 'Message hidden by the moderator (the GRAO stays burned).'))
      : el('blockquote', { class: 'g-citacao' }, m.texto),
    el('div', { class: 'g-meta' },
      m.esperando
        ? el('span', {}, m.pedido === m.bloco ? t(`reservada para o bloco #${inteiro(m.bloco)}`, `reserved for block #${inteiro(m.bloco)}`) : t(`na fila para o bloco #${inteiro(m.bloco)}`, `queued for block #${inteiro(m.bloco)}`))
        : el('a', { href: link(`/blocos?bloco=${m.bloco}`) }, t('bloco #', 'block #') + inteiro(m.bloco)),
      el('span', { class: 'mono' }, curto(m.pagador)),
      el('span', {}, `🔥 ${formatarGrao(m.queimado, 0)} GRAO`),
      url ? el('a', { href: url, rel: 'noopener' }, t('ver na blockchain', 'view on chain')) : ''));
}

async function atualizar() {
  resumo = await pedir('/api/mensagens?limite=100' + (carteira ? '&pagador=' + carteira.conta : ''));
  $('g-preco').textContent = formatarGrao(resumo.preco, 0);
  $('g-proximo').textContent = '#' + inteiro(resumo.proximoBloco);
  $('g-fila').textContent = resumo.naFila ? t(`${inteiro(resumo.naFila)} na fila antes`, `${inteiro(resumo.naFila)} queued before`) : t('sem fila agora', 'no queue now');
  $('g-total').textContent = inteiro(resumo.mensagens.length);
  for (const id of ['g-max', 'g-max2']) $(id).textContent = String(resumo.maxCaracteres);
  $('g-lista').replaceChildren(...(resumo.mensagens.length
    ? resumo.mensagens.map(item)
    : [el('p', { class: 'suave' }, t('Nenhuma mensagem ainda. A primeira pode ser a sua.', 'No messages yet. The first one can be yours.'))]));
  previa();
  botaoGravar();
}

function previa() {
  const bruto = $('g-texto').value;
  const n = [...bruto.normalize('NFC').replace(/\s+/gu, ' ').trim()].length;
  $('g-conta').textContent = String(n);
  $('g-conta').parentElement.classList.toggle('passou', n > MAX_CARACTERES);
  const r = limparTexto(bruto);
  $('g-previa-texto').textContent = r.texto || '…';
  $('g-aviso-revisao').classList.toggle('oculto', !(r.texto && precisaRevisao(r.texto)));
  $('g-erro-texto').classList.toggle('oculto', !r.erro || !bruto.trim());
  $('g-erro-texto').textContent = r.erro ? erroTexto(r.erro) : '';
  if (resumo) {
    const p = blocoPedido();
    const d = destino(Number.isNaN(p) ? null : p);
    $('g-previa-bloco').textContent = p && !Number.isNaN(p) && d.valeOPedido && d.bloco === p
      ? t(`no bloco #${inteiro(p)} (reservado), queimando ${formatarGrao(resumo.preco, 0)} GRAO`, `in block #${inteiro(p)} (reserved), burning ${formatarGrao(resumo.preco, 0)} GRAO`)
      : t(`no bloco #${inteiro(d.bloco)} (ou no próximo livre), queimando ${formatarGrao(resumo.preco, 0)} GRAO`, `in block #${inteiro(d.bloco)} (or the next free one), burning ${formatarGrao(resumo.preco, 0)} GRAO`);
  }
  avisoBloco();
  botaoGravar();
}

function botaoGravar() {
  const b = $('g-gravar');
  if (!resumo) return;
  b.textContent = t(`🔥 Queimar ${formatarGrao(resumo.preco, 0)} GRAO e gravar`, `🔥 Burn ${formatarGrao(resumo.preco, 0)} GRAO and write`);
  b.disabled = !carteira || !!limparTexto($('g-texto').value).erro || Number.isNaN(blocoPedido()) || (saldo !== null && saldo < BigInt(resumo.preco));
}

async function trocarRede(chainId) {
  const hex = '0x' + chainId.toString(16);
  try {
    await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] });
  } catch (e) {
    if (e.code === 4902 && REDES[chainId]) await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [REDES[chainId]] });
    else throw e;
  }
}

async function lerSaldo() {
  const e = await estado();
  saldo = await carteira.leitor.readContract({ address: e.contrato, abi, functionName: 'balanceOf', args: [carteira.conta] });
  const falta = BigInt(resumo.preco) - saldo;
  $('g-saldo').textContent = t(`Carteira ${curto(carteira.conta)}: ${formatarGrao(saldo, 2)} GRAO.`, `Wallet ${curto(carteira.conta)}: ${formatarGrao(saldo, 2)} GRAO.`)
    + (falta > 0n ? t(` Faltam ${formatarGrao(falta, 2)} GRAO para gravar uma mensagem.`, ` You need ${formatarGrao(falta, 2)} more GRAO to write a message.`) : '');
  botaoGravar();
}

$('g-conectar').onclick = async () => {
  const st = $('g-status');
  if (!window.ethereum) { st.textContent = t('Nenhuma carteira encontrada neste navegador. Instale a MetaMask (ou abra este site pelo navegador do app da carteira).', 'No wallet found in this browser. Install MetaMask (or open this site in your wallet app\'s browser).'); return; }
  try {
    const [conta] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    const e = await estado();
    if (Number(await window.ethereum.request({ method: 'eth_chainId' })) !== e.chainId) await trocarRede(e.chainId);
    carteira = { conta: conta.toLowerCase(), leitor: createPublicClient({ transport: custom(window.ethereum) }) };
    $('g-conectar').textContent = t('Conectado: ', 'Connected: ') + curto(conta);
    $('g-gravar').classList.remove('oculto');
    await atualizar();
    await lerSaldo();
  } catch (err) { st.textContent = t('Não foi possível conectar: ', 'Could not connect: ') + (err.shortMessage || err.message); }
};

$('g-gravar').onclick = async () => {
  const st = $('g-status');
  const { texto, erro } = limparTexto($('g-texto').value);
  if (erro) { st.textContent = erroTexto(erro); return; }
  const pedido = blocoPedido();
  if (Number.isNaN(pedido)) { st.textContent = t('Número de bloco inválido.', 'Invalid block number.'); return; }
  const b = $('g-gravar');
  b.disabled = true;
  try {
    const e = await estado();
    await atualizar();
    const d = destino(pedido);
    const onde = pedido && d.valeOPedido && d.bloco === pedido ? t(`no bloco #${inteiro(pedido)}`, `in block #${inteiro(pedido)}`) : t(`no bloco #${inteiro(d.bloco)} (ou no próximo livre)`, `in block #${inteiro(d.bloco)} (or the next free one)`);
    if (!confirm(t(`Queimar ${formatarGrao(resumo.preco, 0)} GRAO para gravar ${onde}:\n\n"${texto}"\n\nO GRAO queimado não volta, e o texto fica para sempre na blockchain.`, `Burn ${formatarGrao(resumo.preco, 0)} GRAO to write ${onde}:\n\n"${texto}"\n\nBurned GRAO does not come back, and the text stays on the blockchain forever.`))) { botaoGravar(); return; }
    let [conta] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    if (Number(await window.ethereum.request({ method: 'eth_chainId' })) !== e.chainId) await trocarRede(e.chainId);
    st.textContent = t('Confirme na sua carteira…', 'Confirm in your wallet…');
    // com bloco escolhido, o "@<bloco>:" vai na frente do texto gravado (comum/mensagem.js)
    const tx = { from: conta, to: e.contrato, data: dadosDaMensagem(comAgenda(texto, pedido), resumo.preco) };
    let hash;
    try {
      hash = await window.ethereum.request({ method: 'eth_sendTransaction', params: [tx] });
    } catch (err) {
      if (err.code !== 4100) throw err;
      await window.ethereum.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] });
      [conta] = await window.ethereum.request({ method: 'eth_accounts' });
      hash = await window.ethereum.request({ method: 'eth_sendTransaction', params: [{ ...tx, from: conta }] });
    }
    st.textContent = t('Enviado, esperando a rede confirmar…', 'Sent, waiting for the network to confirm…');
    const r = await carteira.leitor.waitForTransactionReceipt({ hash, timeout: 120_000 }).catch(() => null);
    if (r && r.status !== 'success') { st.textContent = t('A rede recusou a transação (nada foi queimado além da taxa).', 'The network rejected the transaction (nothing was burned except the fee).'); return; }
    st.textContent = t('Queimado! Esperando o servidor ligar a mensagem ao bloco (uns 30 segundos)…', 'Burned! Waiting for the server to link the message to a block (about 30 seconds)…');
    $('g-texto').value = '';
    $('g-bloco').value = '';
    for (let i = 0; i < 30; i++) {
      await new Promise((ok) => setTimeout(ok, 5000));
      await atualizar().catch(() => {});
      const minha = (resumo.doPagador || []).find((m) => m.tx.toLowerCase() === hash.toLowerCase());
      if (minha) {
        st.textContent = minha.erro
          ? t('O pagamento foi feito, mas não virou mensagem: ', 'The payment went through, but did not become a message: ') + erroTexto(minha.erro)
          : minha.emRevisao
          ? t(`Gravada no bloco #${inteiro(minha.bloco)}. Ela tem link, número ou endereço, então aparece no site depois que o moderador aprovar.`, `Written to block #${inteiro(minha.bloco)}. It has a link, number or address, so it shows on the website after the moderator approves it.`)
          : t(`Pronto! Sua mensagem vai aparecer no bloco #${inteiro(minha.bloco)}.`, `Done! Your message will show in block #${inteiro(minha.bloco)}.`);
        break;
      }
    }
    await lerSaldo().catch(() => {});
  } catch (err) {
    st.textContent = err.code === 4001 ? t('Cancelado na carteira.', 'Cancelled in the wallet.') : t('Não deu certo: ', 'It did not work: ') + (err.shortMessage || err.message);
  } finally { botaoGravar(); }
};

$('g-texto').addEventListener('input', previa);
$('g-bloco').addEventListener('input', previa);
atualizar().catch((e) => { $('g-lista').replaceChildren(el('p', { class: 'erro-texto' }, e.message)); });
setInterval(() => atualizar().catch(() => {}), 30000);
