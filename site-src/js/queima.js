// Queimar GRAO com um código de pedido (Fazenda e Cápsula), pela carteira deste site ou pela MetaMask.
import { createPublicClient, custom, parseAbi, parseUnits, keccak256 } from 'viem';
import { estado, formatarGrao, inteiro, curto, t, link, pedir, el, exploradorTx } from './util.js';
import { identidade, enderecoLocal, estaTrancada, destrancar } from './identidade.js';
import { escolherPagamento } from './pagar-dialogo.js';
import { dadosDaQueima } from '../../comum/fazenda.js';

const abi = parseAbi(['function balanceOf(address) view returns (uint256)']);
const REDES = {
  8453: { chainId: '0x2105', chainName: 'Base', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://mainnet.base.org'], blockExplorerUrls: ['https://basescan.org'] },
  84532: { chainId: '0x14a34', chainName: 'Base Sepolia', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://sepolia.base.org'], blockExplorerUrls: ['https://sepolia.basescan.org'] },
};
const pedirCarteira = (method, params) => window.ethereum.request({ method, params });

async function trocarRede(chainId) {
  const hex = '0x' + chainId.toString(16);
  try { await pedirCarteira('wallet_switchEthereumChain', [{ chainId: hex }]); } catch (e) {
    if (e.code === 4902 && REDES[chainId]) await pedirCarteira('wallet_addEthereumChain', [REDES[chainId]]); else throw e;
  }
}
const LIMITE_TAXA = 2n * 10n ** 14n; // 0,0002 ETH: a página não assina taxa maior que isto, venha o que vier do servidor

/** Situação da carteira deste navegador para pagar `grao`. */
async function opcaoNavegador(grao) {
  const end = enderecoLocal();
  if (!end) return { id: 'navegador', titulo: t('Carteira deste site', 'This site\'s wallet'), texto: t('Você ainda não tem uma neste navegador.', 'You do not have one in this browser yet.'), link: [link('/carteira'), t('Criar a minha', 'Create mine')], desligado: true };
  const [s, x] = await Promise.all([pedir('/api/saldo/' + end).catch(() => null), pedir('/api/taxas').catch(() => null)]);
  const o = { id: 'navegador', titulo: t(`Carteira deste site (${curto(end)})`, `This site's wallet (${curto(end)})`), senha: estaTrancada() };
  if (!s || !x) return { ...o, desligado: true, texto: t('Não consegui ler o saldo agora. Tente de novo em instantes.', 'Could not read the balance now. Try again shortly.') };
  const tem = t(`Tem ${formatarGrao(s.grao, 2)} GRAO.`, `Holds ${formatarGrao(s.grao, 2)} GRAO.`);
  if (BigInt(s.grao) < parseUnits(String(grao), 18)) return { ...o, desligado: true, texto: tem + ' ' + t(`Precisa de ${inteiro(grao)}. O que você minerou só conta depois de sacado; o saque também é sem taxa.`, `Needs ${inteiro(grao)}. What you mined only counts after it is withdrawn; withdrawing is free of fees too.`), link: [link('/carteira'), t('Ir para a carteira', 'Go to the wallet')] };
  if (!x.ativo) return { ...o, desligado: true, texto: tem + ' ' + t('A taxa grátis está sem saldo agora; tente mais tarde.', 'The free fee has no funds now; try later.') };
  return { ...o, texto: tem + ' ' + t('Sem MetaMask e sem taxa: a taxa da rede é por conta do Grão.', 'No MetaMask and no fee: Grão pays the network fee.') };
}
// ---- pagamento em andamento: fica anotado neste navegador, para ninguém pagar duas vezes sem querer
// (nem depois de recarregar a página). `antes` é quanto o servidor já tinha lido de queima para o pedido:
// quando ele passa disso, o pagamento entrou.
const nota = (ref) => 'grao.pagando.' + ref;
export function andamento(ref) {
  try { const a = JSON.parse(localStorage.getItem(nota(ref))); return a && Date.now() - a.quando < 86400e3 ? a : null; } catch { return null; }
}
export function esquecer(ref) { try { localStorage.removeItem(nota(ref)); } catch {} }
function anotar(ref, a) { try { localStorage.setItem(nota(ref), JSON.stringify({ quando: Date.now(), ...a })); } catch {} }
/** O quadro "pagamento em andamento". `aqui`: esta página ainda está cuidando dele; `liberar`: o que fazer se a pessoa disser que não pagou. */
export function avisoAndamento(ref, { aqui, liberar }) {
  const a = andamento(ref), enviado = Boolean(a.hash);
  return el('div', { class: 'pg-aviso', role: 'status' }, el('strong', {}, enviado ? t(`Pagamento de ${inteiro(a.grao)} GRAO em andamento`, `Payment of ${inteiro(a.grao)} GRAO in progress`) : t(`Pagamento de ${inteiro(a.grao)} GRAO aberto na sua carteira`, `Payment of ${inteiro(a.grao)} GRAO open in your wallet`)),
    el('p', {}, enviado ? t('Já foi enviado e não dá mais para cancelar. Ele aparece aqui sozinho em até 1 ou 2 minutos. Não pague de novo.', 'It was sent and can no longer be cancelled. It will show up here by itself within 1 or 2 minutes. Do not pay again.')
      : t('Se você confirmar lá, o GRAO é queimado. Se não quiser, cancele na carteira.', 'If you confirm it there, the GRAO is burned. If you do not want it, cancel it in the wallet.')),
    ...(a.url ? [el('a', { href: a.url, target: '_blank', rel: 'noopener' }, t('Ver na rede', 'View on the network'))] : []),
    ...(!aqui && (!enviado || Date.now() - a.quando > 180e3) ? [el('button', { type: 'button', class: 'botao secundario pequeno', id: 'pg-liberar', onclick: () => {
      if (confirm(t('Só continue se a sua carteira mostra que este pagamento foi cancelado ou falhou. Se ele foi confirmado, um novo pagamento queima GRAO de novo.', 'Only continue if your wallet shows this payment was cancelled or failed. If it was confirmed, a new payment burns GRAO again.'))) { esquecer(ref); liberar(); }
    } }, t('Não paguei: liberar', 'I did not pay: unlock'))] : []));
}

/**
 * Pede a queima de `grao` GRAO para `ref`: a pessoa escolhe a carteira deste site ou a MetaMask.
 * `pergunta` é o texto da confirmação e `dizer` mostra o andamento.
 * Devolve o código da transação já confirmada, ou null se a pessoa desistiu.
 */
export async function queimar({ grao, ref, antes, pergunta, dizer }) {
  const emAndamento = () => new Error(t('já há um pagamento em andamento; espere ele terminar.', 'a payment is already in progress; wait for it to finish.'));
  if (andamento(ref)) throw emAndamento();
  dizer(t('Vendo as suas carteiras…', 'Checking your wallets…'));
  const daqui = await opcaoNavegador(grao);
  const fora = window.ethereum ? { id: 'metamask', titulo: t('MetaMask ou outra carteira', 'MetaMask or another wallet'), texto: t('A carteira cobra a taxa da rede, em ETH na rede Base.', 'The wallet charges the network fee, in ETH on Base.') }
    : { id: 'metamask', titulo: t('MetaMask ou outra carteira', 'MetaMask or another wallet'), desligado: true, texto: t('Nenhuma encontrada aqui. Instale a MetaMask, ou abra este site pelo navegador do app da carteira.', 'None found here. Install MetaMask, or open this site in your wallet app\'s browser.') };
  for (let erro = ''; ;) {
    const e = await escolherPagamento({ pergunta, opcoes: [daqui, fora], erro });
    if (!e) return null;
    if (andamento(ref)) throw emAndamento(); // começou em outra aba enquanto esta janelinha estava aberta
    if (e.id === 'metamask') return pelaMetaMask({ grao, ref, antes, dizer });
    if (estaTrancada()) { try { await destrancar(e.senha); } catch { erro = t('Senha errada.', 'Wrong password.'); continue; } }
    return peloNavegador({ grao, ref, antes, dizer });
  }
}
/** Assina aqui a queima; o servidor confere, manda o ETH da taxa e põe na rede. */
async function peloNavegador({ grao, ref, antes, dizer }) {
  const i = identidade(), e = await estado();
  dizer(t('Preparando o pagamento…', 'Preparing the payment…'));
  const p = await pedir('/api/queima/preparar', { conta: i.address, ref, valor: grao });
  const gas = BigInt(p.gas), maxFeePerGas = BigInt(p.maxFeePerGas);
  if (gas * maxFeePerGas > LIMITE_TAXA) throw new Error(t('a taxa da rede está alta demais agora; tente mais tarde.', 'the network fee is too high right now; try later.'));
  // o que é assinado é montado aqui: queima de 100%, deste valor, para este pedido
  const bruta = await i.signTransaction({ type: 'eip1559', chainId: e.chainId, to: e.contrato, value: 0n, data: dadosDaQueima(ref, parseUnits(String(grao), 18)), nonce: Number(p.nonce), gas, maxFeePerGas, maxPriorityFeePerGas: BigInt(p.maxPriorityFeePerGas) });
  const hash = keccak256(bruta);
  anotar(ref, { grao, antes, hash, url: exploradorTx(e.chainId, hash) });
  dizer(t('Enviado, esperando a rede confirmar…', 'Sent, waiting for the network to confirm…'));
  let r;
  try { r = await pedir('/api/queima/mandar', { bruta, ref, valor: grao }); } catch (err) {
    // recusa do servidor: nada foi para a rede. Sem resposta (ou erro da rede): pode ter ido, então a nota fica
    if (err.status && (err.status < 500 || err.status === 503)) { esquecer(ref); throw err; }
    throw new Error(t('não tive resposta. O pagamento pode ter sido feito: espere uns minutos antes de tentar de novo.', 'no answer came back. The payment may have gone through: wait a few minutes before trying again.'));
  }
  dizer(t('Queimado! Esperando o servidor ler a rede (até 1 minuto)…', 'Burned! Waiting for the server to read the network (up to 1 minute)…'));
  return r.tx;
}
async function pelaMetaMask({ grao, ref, antes, dizer }) {
  let [conta] = await pedirCarteira('eth_requestAccounts');
  const e = await estado();
  if (Number(await pedirCarteira('eth_chainId')) !== e.chainId) await trocarRede(e.chainId);
  const leitor = createPublicClient({ transport: custom(window.ethereum) });
  const valor = parseUnits(String(grao), 18);
  const saldo = await leitor.readContract({ address: e.contrato, abi, functionName: 'balanceOf', args: [conta] });
  if (saldo < valor) throw new Error(t(`a carteira ${curto(conta)} tem ${formatarGrao(saldo, 2)} GRAO e precisa de ${inteiro(grao)}.`, `wallet ${curto(conta)} has ${formatarGrao(saldo, 2)} GRAO and needs ${inteiro(grao)}.`));
  anotar(ref, { grao, antes });
  dizer(t('Confirme na sua carteira…', 'Confirm in your wallet…'));
  const tx = { to: e.contrato, data: dadosDaQueima(ref, valor) };
  let hash;
  try {
    try { hash = await pedirCarteira('eth_sendTransaction', [{ ...tx, from: conta }]); } catch (err) {
      if (err.code !== 4100) throw err;
      await pedirCarteira('wallet_requestPermissions', [{ eth_accounts: {} }]);
      [conta] = await pedirCarteira('eth_accounts');
      hash = await pedirCarteira('eth_sendTransaction', [{ ...tx, from: conta }]);
    }
  } catch (err) { esquecer(ref); throw err; }
  anotar(ref, { grao, antes, hash, url: exploradorTx(e.chainId, hash) });
  dizer(t('Enviado, esperando a rede confirmar…', 'Sent, waiting for the network to confirm…'));
  const r = await leitor.waitForTransactionReceipt({ hash, timeout: 120_000 }).catch(() => null);
  if (r && r.status !== 'success') esquecer(ref);
  if (r && r.status !== 'success') throw new Error(t('a rede recusou a transação (nada foi queimado além da taxa).', 'the network rejected the transaction (nothing was burned except the fee).'));
  dizer(t('Queimado! Esperando o servidor ler a rede (até 1 minuto)…', 'Burned! Waiting for the server to read the network (up to 1 minute)…'));
  return hash;
}
export const motivo = (e) => (e.code === 4001 ? t('Cancelado na carteira. Nada foi queimado.', 'Cancelled in the wallet. Nothing was burned.') : t('Não deu certo: ', 'It did not work: ') + (e.shortMessage || e.message));
