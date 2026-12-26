// Queimar GRAO com um código de pedido (Fazenda e Cápsula), pela carteira deste site ou pela MetaMask.
import { createPublicClient, custom, parseAbi, parseUnits } from 'viem';
import { estado, formatarGrao, inteiro, curto, t, link, pedir } from './util.js';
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
/**
 * Pede a queima de `grao` GRAO para `ref`: a pessoa escolhe a carteira deste site ou a MetaMask.
 * `pergunta` é o texto da confirmação e `dizer` mostra o andamento.
 * Devolve o código da transação já confirmada, ou null se a pessoa desistiu.
 */
export async function queimar({ grao, ref, pergunta, dizer }) {
  dizer(t('Vendo as suas carteiras…', 'Checking your wallets…'));
  const daqui = await opcaoNavegador(grao);
  const fora = window.ethereum ? { id: 'metamask', titulo: t('MetaMask ou outra carteira', 'MetaMask or another wallet'), texto: t('A carteira cobra a taxa da rede, em ETH na rede Base.', 'The wallet charges the network fee, in ETH on Base.') }
    : { id: 'metamask', titulo: t('MetaMask ou outra carteira', 'MetaMask or another wallet'), desligado: true, texto: t('Nenhuma encontrada aqui. Instale a MetaMask, ou abra este site pelo navegador do app da carteira.', 'None found here. Install MetaMask, or open this site in your wallet app\'s browser.') };
  for (let erro = ''; ;) {
    const e = await escolherPagamento({ pergunta, opcoes: [daqui, fora], erro });
    if (!e) return null;
    if (e.id === 'metamask') return pelaMetaMask({ grao, ref, dizer });
    if (estaTrancada()) { try { await destrancar(e.senha); } catch { erro = t('Senha errada.', 'Wrong password.'); continue; } }
    return peloNavegador({ grao, ref, dizer });
  }
}
/** Assina aqui a queima; o servidor confere, manda o ETH da taxa e põe na rede. */
async function peloNavegador({ grao, ref, dizer }) {
  const i = identidade(), e = await estado();
  dizer(t('Preparando o pagamento…', 'Preparing the payment…'));
  const p = await pedir('/api/queima/preparar', { conta: i.address, ref, valor: grao });
  const gas = BigInt(p.gas), maxFeePerGas = BigInt(p.maxFeePerGas);
  if (gas * maxFeePerGas > LIMITE_TAXA) throw new Error(t('a taxa da rede está alta demais agora; tente mais tarde.', 'the network fee is too high right now; try later.'));
  // o que é assinado é montado aqui: queima de 100%, deste valor, para este pedido
  const bruta = await i.signTransaction({ type: 'eip1559', chainId: e.chainId, to: e.contrato, value: 0n, data: dadosDaQueima(ref, parseUnits(String(grao), 18)), nonce: Number(p.nonce), gas, maxFeePerGas, maxPriorityFeePerGas: BigInt(p.maxPriorityFeePerGas) });
  dizer(t('Enviado, esperando a rede confirmar…', 'Sent, waiting for the network to confirm…'));
  const r = await pedir('/api/queima/mandar', { bruta, ref, valor: grao });
  dizer(t('Queimado! Esperando o servidor ler a rede (até 1 minuto)…', 'Burned! Waiting for the server to read the network (up to 1 minute)…'));
  return r.tx;
}
async function pelaMetaMask({ grao, ref, dizer }) {
  let [conta] = await pedirCarteira('eth_requestAccounts');
  const e = await estado();
  if (Number(await pedirCarteira('eth_chainId')) !== e.chainId) await trocarRede(e.chainId);
  const leitor = createPublicClient({ transport: custom(window.ethereum) });
  const valor = parseUnits(String(grao), 18);
  const saldo = await leitor.readContract({ address: e.contrato, abi, functionName: 'balanceOf', args: [conta] });
  if (saldo < valor) throw new Error(t(`a carteira ${curto(conta)} tem ${formatarGrao(saldo, 2)} GRAO e precisa de ${inteiro(grao)}.`, `wallet ${curto(conta)} has ${formatarGrao(saldo, 2)} GRAO and needs ${inteiro(grao)}.`));
  dizer(t('Confirme na sua carteira…', 'Confirm in your wallet…'));
  const tx = { to: e.contrato, data: dadosDaQueima(ref, valor) };
  let hash;
  try { hash = await pedirCarteira('eth_sendTransaction', [{ ...tx, from: conta }]); } catch (err) {
    if (err.code !== 4100) throw err;
    await pedirCarteira('wallet_requestPermissions', [{ eth_accounts: {} }]);
    [conta] = await pedirCarteira('eth_accounts');
    hash = await pedirCarteira('eth_sendTransaction', [{ ...tx, from: conta }]);
  }
  dizer(t('Enviado, esperando a rede confirmar…', 'Sent, waiting for the network to confirm…'));
  const r = await leitor.waitForTransactionReceipt({ hash, timeout: 120_000 }).catch(() => null);
  if (r && r.status !== 'success') throw new Error(t('a rede recusou a transação (nada foi queimado além da taxa).', 'the network rejected the transaction (nothing was burned except the fee).'));
  dizer(t('Queimado! Esperando o servidor ler a rede (até 1 minuto)…', 'Burned! Waiting for the server to read the network (up to 1 minute)…'));
  return hash;
}
export const motivo = (e) => (e.code === 4001 ? t('Cancelado na carteira.', 'Cancelled in the wallet.') : t('Não deu certo: ', 'It did not work: ') + (e.shortMessage || e.message));
