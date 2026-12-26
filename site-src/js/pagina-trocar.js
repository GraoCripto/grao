// Trocar: compra e venda de GRAO com ETH direto na pool da Uniswap v4 (Base), pela carteira da
// pessoa (window.ethereum). Cotação no V4Quoter, troca no Universal Router (ver comum/troca.js).
import { createPublicClient, custom, http, formatEther, parseUnits } from 'viem';
import { $, estado, formatarGrao, curto, t, EN, LOCALE, RPC_PUBLICA, exploradorTx } from './util.js';
import { iniciarGraficoPool } from './grafico-pool.js';
import { UNISWAP, cotar, impactoDe, minimoCom, txTroca, passosVenda, precoAtual, abiErc20 } from '../../comum/troca.js';

const REDES = {
  8453: { chainId: '0x2105', chainName: 'Base', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://mainnet.base.org'], blockExplorerUrls: ['https://basescan.org'] },
};
const FOLGA_TAXA = parseUnits('0.00002', 18); // ETH que a compra deixa na carteira para a taxa
const AVISO_IMPACTO = 5, TRAVA_IMPACTO = 15; // % abaixo do preço atual

let e = null;          // /api/estado
let compra = true;     // true: ETH -> GRAO
let carteira = null;   // { conta, leitor }
let saldos = { eth: null, grao: null };
let cot = null;        // { valor, saida, preco, impacto } da última cotação válida
let passos = [];       // autorizações que faltam para vender
let ocupado = false;
let leitorPublico = null;
let pedido = 0;

const leitor = () => carteira?.leitor || leitorPublico;
const st = (txt) => { $('tr-status').textContent = txt; };

function lerValor(txt) {
  let s = String(txt || '').trim().replace(/\s/g, '');
  s = EN ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{0,18})?$/.test(s)) return null;
  const v = parseUnits(s, 18);
  return v > 0n ? v : null;
}
function fmtEth(wei, casas = 8) {
  const n = Number(formatEther(wei));
  return n.toLocaleString(LOCALE, { maximumFractionDigits: n !== 0 && n < 0.0001 ? 10 : casas });
}
const fmtNum = (n, casas = 0) => n.toLocaleString(LOCALE, { maximumFractionDigits: casas });
const moedaEntra = () => (compra ? 'ETH' : 'GRAO');
const moedaSai = () => (compra ? 'GRAO' : 'ETH');
const fmtSai = (wei) => (compra ? formatarGrao(wei, 2) : fmtEth(wei));

function desenharLado() {
  $('tr-comprar').setAttribute('aria-pressed', String(compra));
  $('tr-vender').setAttribute('aria-pressed', String(!compra));
  $('tr-moeda-entra').textContent = moedaEntra();
  $('tr-moeda-sai').textContent = moedaSai();
  $('tr-tudo').classList.toggle('oculto', !carteira || compra);
  desenharSaldo();
}

function desenharSaldo() {
  const s = compra ? saldos.eth : saldos.grao;
  $('tr-saldo-entra').textContent = carteira && s !== null
    ? t('Na sua carteira: ', 'In your wallet: ') + (compra ? fmtEth(s) + ' ETH' : formatarGrao(s, 2) + ' GRAO')
    : '';
}

function limparCotacao() {
  cot = null;
  $('tr-saida').textContent = '0';
  for (const id of ['tr-preco', 'tr-impacto', 'tr-minimo']) $(id).textContent = '—';
  $('tr-aviso').classList.add('oculto');
  $('tr-entendi-caixa').classList.add('oculto');
  $('tr-entendi').checked = false;
}

function aviso(txt) {
  $('tr-aviso').textContent = txt;
  $('tr-aviso').classList.toggle('oculto', !txt);
}

function botoes() {
  const b = $('tr-trocar');
  b.textContent = compra ? t('Comprar GRAO', 'Buy GRAO') : t('Vender GRAO', 'Sell GRAO');
  b.classList.toggle('oculto', !carteira);
  const precisaAutorizar = carteira && !compra && passos.length > 0;
  $('tr-autorizar').classList.toggle('oculto', !precisaAutorizar);
  const travado = cot && cot.impacto > TRAVA_IMPACTO && !$('tr-entendi').checked;
  b.disabled = ocupado || !carteira || !cot || !!cot.erro || precisaAutorizar || travado;
  $('tr-autorizar').disabled = ocupado;
  for (const id of ['tr-valor', 'tr-tolerancia', 'tr-comprar', 'tr-vender', 'tr-tudo']) $(id).disabled = ocupado; // o que foi confirmado é o que vai
}

async function atualizarPrecoPool() {
  try {
    const p = await precoAtual(leitor(), e.chainId, e.contrato);
    $('tr-preco-pool').textContent = `1 ETH = ${fmtNum(p)} GRAO`;
    return p;
  } catch { $('tr-preco-pool').textContent = '—'; return null; }
}

async function lerSaldos() {
  if (!carteira) return;
  const [eth, grao] = await Promise.all([
    carteira.leitor.getBalance({ address: carteira.conta }),
    carteira.leitor.readContract({ address: e.contrato, abi: abiErc20, functionName: 'balanceOf', args: [carteira.conta] }),
  ]);
  saldos = { eth, grao };
  desenharSaldo();
}

async function lerPassos(valor) {
  passos = carteira && !compra && valor
    ? await passosVenda(carteira.leitor, e.chainId, e.contrato, carteira.conta, valor, Math.floor(Date.now() / 1000)).catch(() => [])
    : [];
}

/** Cotação do valor digitado (com espera curta enquanto a pessoa digita). */
let espera = null;
function aoDigitar() {
  clearTimeout(espera);
  pedido++; // uma cotação que ainda não chegou é do valor antigo: não vale mais
  const valor = lerValor($('tr-valor').value);
  if (!valor) { limparCotacao(); passos = []; botoes(); return; }
  limparCotacao(); // a cotação do valor anterior não pode ser usada enquanto a nova não chega
  botoes();
  $('tr-saida').textContent = '…';
  espera = setTimeout(() => cotarAgora(valor), 350);
}

async function cotarAgora(valor) {
  const meu = ++pedido;
  const lado = compra;
  limparCotacao();
  $('tr-saida').textContent = '…';
  try {
    const [saida, spot] = await Promise.all([cotar(leitor(), e.chainId, e.contrato, lado, valor), atualizarPrecoPool()]);
    await lerPassos(valor);
    if (meu !== pedido || lado !== compra) return;
    const porEth = lado ? Number(formatEther(saida)) / Number(formatEther(valor)) : Number(formatEther(valor)) / Number(formatEther(saida));
    const impacto = impactoDe(lado, valor, saida, spot);
    cot = { valor, saida, impacto, lado };
    $('tr-saida').textContent = fmtSai(saida);
    $('tr-preco').textContent = Number.isFinite(porEth) ? `1 ETH = ${fmtNum(porEth)} GRAO` : '—';
    $('tr-impacto').textContent = impacto === null ? '—' : '−' + fmtNum(impacto, 1) + '%';
    $('tr-minimo').textContent = fmtSai(minimoCom(saida, Number($('tr-tolerancia').value))) + ' ' + moedaSai();
    // avisos: saldo e preço
    const saldo = lado ? saldos.eth : saldos.grao;
    if (impacto === null) {
      cot.erro = true;
      aviso(t('Não deu para ler o preço atual da pool, então não dá para saber se esta troca é justa. Tente de novo em instantes.', 'Could not read the current pool price, so there is no way to tell whether this swap is fair. Try again in a moment.'));
    } else if (carteira && saldo !== null && (lado ? valor + FOLGA_TAXA > saldo : valor > saldo)) {
      cot.erro = true;
      aviso(lado ? t('Saldo de ETH insuficiente (deixe um pouco para a taxa da rede).', 'Not enough ETH (leave a little for the network fee).') : t('Saldo de GRAO insuficiente.', 'Not enough GRAO.'));
    } else if (impacto > AVISO_IMPACTO) {
      aviso(t(`Atenção: a pool é pequena e esta troca sai ${fmtNum(impacto, 1)}% abaixo do preço atual (já contando a tarifa de 0,9%). Um valor menor sai mais perto do preço.`,
        `Warning: the pool is small and this swap is ${fmtNum(impacto, 1)}% below the current price (including the 0.9% fee). A smaller amount gets closer to the price.`));
      $('tr-entendi-caixa').classList.toggle('oculto', impacto <= TRAVA_IMPACTO);
    }
  } catch (err) {
    if (meu !== pedido) return;
    $('tr-saida').textContent = '—';
    aviso(err.semLiquidez
      ? (lado ? t('A pool não tem GRAO suficiente para esse valor. Tente um valor menor.', 'The pool does not have enough GRAO for this amount. Try a smaller amount.')
        : t('A pool não tem ETH suficiente para esse valor. Tente um valor menor.', 'The pool does not have enough ETH for this amount. Try a smaller amount.'))
      : t('Não deu para cotar agora. Tente de novo em instantes.', 'Could not get a quote right now. Try again in a moment.'));
  }
  botoes();
}

async function trocarRede(chainId) {
  const hex = '0x' + chainId.toString(16);
  try {
    await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] });
  } catch (err) {
    if (err.code === 4902 && REDES[chainId]) await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [REDES[chainId]] });
    else throw err;
  }
}

/** Confere conta e rede antes de mandar; devolve a conta. */
async function prontoParaEnviar() {
  const [conta] = await window.ethereum.request({ method: 'eth_requestAccounts' });
  if (conta.toLowerCase() !== carteira.conta) throw Object.assign(new Error(t('A carteira trocou de conta. Conecte de novo.', 'The wallet switched accounts. Connect again.')), { aviso: true });
  if (Number(await window.ethereum.request({ method: 'eth_chainId' })) !== e.chainId) await trocarRede(e.chainId);
  return conta;
}

async function enviarTx(conta, tx) {
  const hash = await window.ethereum.request({ method: 'eth_sendTransaction', params: [{ from: conta, to: tx.to, data: tx.data, value: '0x' + tx.value.toString(16) }] });
  const r = await carteira.leitor.waitForTransactionReceipt({ hash, timeout: 180_000 }).catch(() => null);
  return { hash, ok: r ? r.status === 'success' : null };
}

function linkTx(hash) {
  const url = exploradorTx(e.chainId, hash);
  if (!url) return;
  const a = document.createElement('a');
  a.href = url; a.rel = 'noopener'; a.textContent = t('Ver na rede', 'View on chain');
  $('tr-status').append(' ', a);
}

const erroCarteira = (err) => (err.code === 4001 ? t('Cancelado na carteira.', 'Cancelled in the wallet.')
  : err.aviso ? err.message : t('Não deu certo: ', 'It did not work: ') + (err.shortMessage || err.message));

async function autorizar() {
  ocupado = true; botoes();
  try {
    const conta = await prontoParaEnviar();
    for (const p of passos) {
      st(t('Confirme a autorização na sua carteira…', 'Confirm the approval in your wallet…'));
      const r = await enviarTx(conta, p.tx);
      if (r.ok === false) { st(t('A rede recusou a autorização.', 'The network rejected the approval.')); linkTx(r.hash); return; }
    }
    st(t('Autorizado. Agora é só vender.', 'Approved. Now you can sell.'));
    await lerPassos(lerValor($('tr-valor').value));
  } catch (err) { st(erroCarteira(err)); }
  finally { ocupado = false; botoes(); }
}

async function trocar() {
  const valor = lerValor($('tr-valor').value);
  if (!valor || !cot || cot.erro || cot.valor !== valor || cot.lado !== compra) return;
  ocupado = true; botoes();
  const lado = compra, mostrada = cot, entendi = $('tr-entendi').checked;
  const tolerancia = Number($('tr-tolerancia').value), minimoMostrado = minimoCom(mostrada.saida, tolerancia);
  let depois = '';
  try {
    const conta = await prontoParaEnviar();
    // cota de novo na hora de mandar: o preço pode ter mudado
    st(t('Conferindo o preço…', 'Checking the price…'));
    const [saida, spot] = await Promise.all([cotar(carteira.leitor, e.chainId, e.contrato, lado, valor), atualizarPrecoPool()]);
    const impacto = impactoDe(lado, valor, saida, spot);
    // nada é mandado se o preço não pôde ser lido, se sairia menos que o mínimo mostrado na tela ou se
    // a diferença passou da trava sem a pessoa ter aceitado
    if (impacto === null) { depois = t('Não deu para ler o preço atual da pool. Nada foi enviado; tente de novo em instantes.', 'Could not read the current pool price. Nothing was sent; try again in a moment.'); return; }
    if (saida < minimoMostrado || (impacto > TRAVA_IMPACTO && !entendi)) { depois = t('O preço mudou desde a cotação. Nada foi enviado; confira os valores novos e tente de novo.', 'The price changed since the quote. Nothing was sent; check the new amounts and try again.'); return; }
    // o mínimo nunca fica abaixo do que a tela prometeu
    const minimo = [minimoCom(saida, tolerancia), minimoMostrado].reduce((a, b) => (a > b ? a : b));
    const txt = lado
      ? t(`Comprar cerca de ${formatarGrao(saida, 2)} GRAO pagando ${fmtEth(valor)} ETH?\n\nMínimo garantido: ${formatarGrao(minimo, 2)} GRAO (se sair menos, a rede recusa).`,
        `Buy about ${formatarGrao(saida, 2)} GRAO paying ${fmtEth(valor)} ETH?\n\nGuaranteed minimum: ${formatarGrao(minimo, 2)} GRAO (if less, the network rejects it).`)
      : t(`Vender ${formatarGrao(valor, 2)} GRAO por cerca de ${fmtEth(saida)} ETH?\n\nMínimo garantido: ${fmtEth(minimo)} ETH (se sair menos, a rede recusa).`,
        `Sell ${formatarGrao(valor, 2)} GRAO for about ${fmtEth(saida)} ETH?\n\nGuaranteed minimum: ${fmtEth(minimo)} ETH (if less, the network rejects it).`);
    if (!confirm(txt)) { st(''); return; }
    st(t('Confirme a troca na sua carteira…', 'Confirm the swap in your wallet…'));
    const prazo = Math.floor(Date.now() / 1000) + 20 * 60;
    const r = await enviarTx(conta, txTroca({ chainId: e.chainId, grao: e.contrato, compra: lado, valor, minimo, prazo }));
    st(r.ok === true ? t('Pronto! Troca feita.', 'Done! Swap completed.')
      : r.ok === false ? t('A rede recusou a troca (o preço mudou ou o prazo venceu). Só a taxa foi cobrada.', 'The network rejected the swap (the price moved or the deadline passed). Only the fee was charged.')
      : t('Enviada, mas a confirmação está demorando. Confira o saldo daqui a pouco.', 'Sent, but the confirmation is taking a while. Check your balance in a moment.'));
    linkTx(r.hash);
    if (r.ok) $('tr-valor').value = '';
    await lerSaldos().catch(() => {});
  } catch (err) {
    st(err.semLiquidez ? t('A pool não tem liquidez para esse valor agora. Tente um valor menor.', 'The pool does not have liquidity for this amount now. Try a smaller amount.') : erroCarteira(err));
  } finally {
    ocupado = false;
    if (depois) st(depois);
    aoDigitar();
  }
}

async function conectar() {
  if (!window.ethereum) { st(t('Nenhuma carteira encontrada neste navegador. Instale a MetaMask (ou abra este site pelo navegador do app da carteira).', 'No wallet found in this browser. Install MetaMask (or open this site in your wallet app\'s browser).')); return; }
  try {
    const [conta] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    if (Number(await window.ethereum.request({ method: 'eth_chainId' })) !== e.chainId) await trocarRede(e.chainId);
    carteira = { conta: conta.toLowerCase(), leitor: createPublicClient({ transport: custom(window.ethereum) }) };
    $('tr-conectar').textContent = t('Conectado: ', 'Connected: ') + curto(conta);
    st('');
    await lerSaldos();
    desenharLado();
    aoDigitar();
  } catch (err) { st(t('Não foi possível conectar: ', 'Could not connect: ') + (err.shortMessage || err.message)); }
}

function escolher(lado) {
  if (compra === lado) return;
  compra = lado;
  $('tr-valor').value = '';
  passos = [];
  limparCotacao();
  desenharLado();
  botoes();
}

async function iniciar() {
  e = await estado();
  if (!UNISWAP[e.chainId] || !e.contrato) {
    st(t('A troca só funciona na rede Base.', 'Swapping only works on the Base network.'));
    for (const id of ['tr-conectar', 'tr-valor']) $(id).disabled = true;
    return;
  }
  leitorPublico = createPublicClient({ transport: http(window.GRAO_RPC || RPC_PUBLICA[e.chainId]) });
  $('tr-uniswap').href = `https://app.uniswap.org/swap?chain=base&inputCurrency=NATIVE&outputCurrency=${e.contrato}`;
  $('tr-comprar').onclick = () => escolher(true);
  $('tr-vender').onclick = () => escolher(false);
  $('tr-valor').addEventListener('input', aoDigitar);
  $('tr-tolerancia').onchange = aoDigitar;
  $('tr-entendi').onchange = botoes;
  $('tr-conectar').onclick = conectar;
  $('tr-autorizar').onclick = autorizar;
  $('tr-trocar').onclick = trocar;
  $('tr-tudo').onclick = () => { if (saldos.grao) { $('tr-valor').value = formatarGrao(saldos.grao, 18).replace(EN ? /,/g : /\./g, ''); aoDigitar(); } };
  if (/[?&]vender\b/.test(location.search)) escolher(false);
  desenharLado();
  botoes();
  atualizarPrecoPool();
  iniciarGraficoPool(e.chainId);
}

iniciar().catch((err) => st(err.message));
