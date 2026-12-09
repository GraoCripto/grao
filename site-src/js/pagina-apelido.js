// Apelido no ranking: escolhe um nome, confere se está livre, queima GRAO pela carteira e mostra os nomes.
import { createPublicClient, custom, parseAbi } from 'viem';
import { $, pedir, estado, formatarGrao, inteiro, el, curto, t } from './util.js';
import { limparNome, chaveDoNome, dadosDoNome } from '../../comum/apelido.js';
import { precisaRevisao } from '../../comum/mensagem.js';

const abi = parseAbi(['function balanceOf(address) view returns (uint256)']);
const REDES = {
  8453: { chainId: '0x2105', chainName: 'Base', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://mainnet.base.org'], blockExplorerUrls: ['https://basescan.org'] },
  84532: { chainId: '0x14a34', chainName: 'Base Sepolia', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://sepolia.base.org'], blockExplorerUrls: ['https://sepolia.basescan.org'] },
};
const ERROS = {
  vazio: ['Escreva um nome.', 'Write a name.'],
  curto: ['Curto demais: use pelo menos 3 caracteres, com 2 letras ou números.', 'Too short: use at least 3 characters, with 2 letters or numbers.'],
  longo: ['Passou de 20 caracteres.', 'More than 20 characters.'],
  caractere: ['Use só letras, números, espaço, . _ - e emoji.', 'Use only letters, numbers, space, . _ - and emoji.'],
  'parece-endereco': ['Não pode parecer um endereço (0x…).', 'It cannot look like an address (0x…).'],
  reservado: ['Esse nome usa uma palavra reservada (criador, fundador, admin, moderador, oficial, suporte).', 'This name uses a reserved word (creator, founder, admin, moderator, official, support).'],
  'em-uso': ['Esse nome já é de outra pessoa.', 'This name already belongs to someone else.'],
  'abaixo-do-preco': ['pagou menos que o preço', 'paid less than the price'],
  'nao-normalizado': ['nome fora do padrão (espaços ou caracteres)', 'name not in the standard form (spaces or characters)'],
};
const erroTexto = (c) => (ERROS[c] ? t(...ERROS[c]) : c);

let resumo = null;
let carteira = null; // { conta, leitor }
let saldo = null;
let consulta = null; // { nome, livre, erro, seu }

function item(a) {
  return el('div', { class: 'g-item' },
    el('div', { class: 'n-linha' },
      el('span', { class: 'g-nome' }, el('span', { class: 'g-nome-texto' }, a.nome), el('span', { class: 'mono g-nome-end' }, ' ' + curto(a.conta)))),
    el('div', { class: 'g-meta' }, el('span', {}, t('desde ', 'since ') + new Date(a.desde * 1000).toLocaleDateString(t('pt-BR', 'en-US')))));
}

async function atualizar() {
  resumo = await pedir('/api/apelidos' + (carteira ? '?conta=' + carteira.conta : ''));
  $('n-preco').textContent = formatarGrao(resumo.preco, 0);
  $('n-total').textContent = inteiro(resumo.lista.length);
  $('n-min').textContent = String(resumo.min);
  $('n-max').textContent = String(resumo.max);
  if (carteira) {
    const at = resumo.atual;
    $('n-atual').textContent = at ? (at.nome || (at.nomePendente ? at.nomePendente : t('(escondido)', '(hidden)'))) : t('sem nome', 'no name');
    $('n-atual-sub').textContent = at?.emRevisao ? t('esperando aprovação do moderador', 'waiting for the moderator\'s approval')
      : at?.oculto ? t('escondido pelo moderador', 'hidden by the moderator') : curto(carteira.conta);
    $('n-previa-end').textContent = ' ' + curto(carteira.conta);
  }
  $('n-lista').replaceChildren(...(resumo.lista.length
    ? resumo.lista.map(item)
    : [el('p', { class: 'suave' }, t('Ninguém tem nome ainda. O primeiro pode ser você.', 'Nobody has a name yet. The first one can be you.'))]));
  previa();
}

let espera = null;
function previa() {
  const bruto = $('n-nome').value;
  const r = limparNome(bruto);
  $('n-previa-nome').textContent = r.texto || '…';
  $('n-aviso-revisao').classList.toggle('oculto', !(r.texto && precisaRevisao(r.texto)));
  const livre = $('n-livre');
  livre.classList.remove('ok', 'ruim');
  if (!bruto.trim()) { livre.textContent = ''; consulta = null; return botaoGravar(); }
  if (r.erro) { livre.textContent = erroTexto(r.erro); livre.classList.add('ruim'); consulta = null; return botaoGravar(); }
  livre.textContent = t('Conferindo…', 'Checking…');
  consulta = null;
  botaoGravar();
  clearTimeout(espera);
  espera = setTimeout(async () => {
    const nome = r.texto;
    try {
      const c = (await pedir('/api/apelidos?nome=' + encodeURIComponent(nome) + (carteira ? '&conta=' + carteira.conta : ''))).consulta;
      if (limparNome($('n-nome').value).texto !== nome) return; // a pessoa já digitou outra coisa
      consulta = { nome, ...c };
      const igual = carteira && resumo?.atual && !resumo.atual.oculto && resumo.atual.nome && chaveDoNome(resumo.atual.nome) === chaveDoNome(nome) && resumo.atual.nome === nome;
      if (igual) { livre.textContent = t('Esse já é o seu nome.', 'That is already your name.'); consulta.livre = false; }
      else if (c.livre) { livre.textContent = c.seu ? t('✓ Esse nome já é seu (pode mudar a forma de escrever).', '✓ This name is already yours (you can change how it is written).') : t('✓ Nome livre.', '✓ Name available.'); livre.classList.add('ok'); }
      else { livre.textContent = erroTexto(c.erro); livre.classList.add('ruim'); }
    } catch { livre.textContent = t('Não deu para conferir agora. Tente de novo.', 'Could not check right now. Try again.'); }
    botaoGravar();
  }, 400);
}

function botaoGravar() {
  const b = $('n-gravar');
  if (!resumo) return;
  b.textContent = t(`🔥 Queimar ${formatarGrao(resumo.preco, 0)} GRAO e usar este nome`, `🔥 Burn ${formatarGrao(resumo.preco, 0)} GRAO and use this name`);
  b.disabled = !carteira || !consulta?.livre || (saldo !== null && saldo < BigInt(resumo.preco));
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
  $('n-saldo').textContent = t(`Carteira ${curto(carteira.conta)}: ${formatarGrao(saldo, 2)} GRAO.`, `Wallet ${curto(carteira.conta)}: ${formatarGrao(saldo, 2)} GRAO.`)
    + (falta > 0n ? t(` Faltam ${formatarGrao(falta, 2)} GRAO para pagar o nome.`, ` You need ${formatarGrao(falta, 2)} more GRAO to pay for the name.`) : '');
  botaoGravar();
}

$('n-conectar').onclick = async () => {
  const st = $('n-status');
  if (!window.ethereum) { st.textContent = t('Nenhuma carteira encontrada neste navegador. Instale a MetaMask (ou abra este site pelo navegador do app da carteira).', 'No wallet found in this browser. Install MetaMask (or open this site in your wallet app\'s browser).'); return; }
  try {
    const [conta] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    const e = await estado();
    if (Number(await window.ethereum.request({ method: 'eth_chainId' })) !== e.chainId) await trocarRede(e.chainId);
    carteira = { conta: conta.toLowerCase(), leitor: createPublicClient({ transport: custom(window.ethereum) }) };
    $('n-conectar').textContent = t('Conectado: ', 'Connected: ') + curto(conta);
    $('n-gravar').classList.remove('oculto');
    await atualizar();
    await lerSaldo();
  } catch (err) { st.textContent = t('Não foi possível conectar: ', 'Could not connect: ') + (err.shortMessage || err.message); }
};

$('n-gravar').onclick = async () => {
  const st = $('n-status');
  const { texto: nome, erro } = limparNome($('n-nome').value);
  if (erro) { st.textContent = erroTexto(erro); return; }
  const b = $('n-gravar');
  b.disabled = true;
  try {
    const e = await estado();
    await atualizar();
    const c = (await pedir('/api/apelidos?nome=' + encodeURIComponent(nome) + '&conta=' + carteira.conta)).consulta;
    if (!c.livre) { st.textContent = erroTexto(c.erro); return; }
    if (!confirm(t(`Queimar ${formatarGrao(resumo.preco, 0)} GRAO para usar o nome:\n\n"${nome}"\n\nno endereço ${carteira.conta}.\n\nO GRAO queimado não volta.`, `Burn ${formatarGrao(resumo.preco, 0)} GRAO to use the name:\n\n"${nome}"\n\non address ${carteira.conta}.\n\nBurned GRAO does not come back.`))) return;
    let [conta] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    if (conta.toLowerCase() !== carteira.conta) { st.textContent = t('A carteira trocou de conta. Conecte de novo.', 'The wallet switched accounts. Connect again.'); return; }
    if (Number(await window.ethereum.request({ method: 'eth_chainId' })) !== e.chainId) await trocarRede(e.chainId);
    st.textContent = t('Confirme na sua carteira…', 'Confirm in your wallet…');
    const tx = { from: conta, to: e.contrato, data: dadosDoNome(nome, resumo.preco) };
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
    st.textContent = t('Queimado! Esperando o servidor registrar o nome (uns 30 segundos)…', 'Burned! Waiting for the server to register the name (about 30 seconds)…');
    for (let i = 0; i < 30; i++) {
      await new Promise((ok) => setTimeout(ok, 5000));
      await atualizar().catch(() => {});
      const meu = (resumo.doPagador || []).find((a) => a.tx.toLowerCase() === hash.toLowerCase());
      if (meu) {
        st.textContent = meu.erro
          ? t('O pagamento foi feito, mas o nome não foi aceito: ', 'The payment went through, but the name was not accepted: ') + erroTexto(meu.erro)
          : meu.emRevisao
          ? t(`Pronto! "${meu.nome}" está esperando aprovação do moderador; depois aparece no ranking.`, `Done! "${meu.nome}" is waiting for the moderator's approval; then it shows on the leaderboard.`)
          : t(`Pronto! Agora você aparece como "${meu.nome}" no ranking.`, `Done! You now show as "${meu.nome}" on the leaderboard.`);
        if (!meu.erro) $('n-nome').value = '';
        break;
      }
    }
    await lerSaldo().catch(() => {});
  } catch (err) {
    st.textContent = err.code === 4001 ? t('Cancelado na carteira.', 'Cancelled in the wallet.') : t('Não deu certo: ', 'It did not work: ') + (err.shortMessage || err.message);
  } finally { previa(); }
};

$('n-nome').addEventListener('input', previa);
atualizar().catch((e) => { $('n-lista').replaceChildren(el('p', { class: 'erro-texto' }, e.message)); });
