import { createPublicClient, custom, http, parseAbi, encodeFunctionData } from 'viem';
import { $, pedir, estado, ehEndereco, formatarGrao, inteiro, exploradorTx, curto, t, LOCALE, EN, erroTxt } from './util.js';
import { contaSalva, ehIdentidadeLocal, assinarVinculo, enderecoLocal, assinarSaqueAuto, estaTrancada } from './identidade.js';
import { iniciarCarteiraNavegador, atualizarSaldo } from './carteira-navegador.js';

// número grande com as casas decimais menores: 596.626<small>,8192</small>
function grao4(id, wei) {
  const e = $(id);
  if (wei === null || wei === undefined) { e.textContent = '—'; return; }
  const txt = formatarGrao(wei, 4);
  const sep = EN ? '.' : ',';
  const i = txt.lastIndexOf(sep);
  if (i < 0) { e.textContent = txt; return; }
  const dec = document.createElement('span');
  dec.className = 'dec';
  dec.textContent = txt.slice(i);
  e.replaceChildren(txt.slice(0, i), dec);
}

const abi = parseAbi([
  'function sacar(address conta, uint256 total, bytes32[] prova)',
  'function sacado(address) view returns (uint256)',
  // o registro proposto só vale depois da espera (500 blocos); esta é a raiz que vale agora
  'function registroEmVigor() view returns (uint64 epoca_, uint64 blocos_, uint256 distribuido_, bytes32 raiz_, bytes32 hashBloco_)',
]);
const REDES = {
  8453: { chainId: '0x2105', chainName: 'Base', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://mainnet.base.org'], blockExplorerUrls: ['https://basescan.org'] },
  84532: { chainId: '0x14a34', chainName: 'Base Sepolia', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://sepolia.base.org'], blockExplorerUrls: ['https://sepolia.basescan.org'] },
};

// leitura sem carteira conectada (quanto já foi sacado): RPC pública da rede
const RPC_PUBLICA = { 8453: 'https://mainnet.base.org', 84532: 'https://sepolia.base.org', 31337: 'http://127.0.0.1:8545' };
const hora = (s) => new Date(s * 1000).toLocaleString(LOCALE, { ...(EN ? {} : { timeZone: 'America/Sao_Paulo' }), day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

let atual = null; // { conta, destino }
let carteira = null; // { conta, wallet, leitor }
// o que esta página já viu sacado, por conta. Esse número nunca diminui no contrato: se a rede pública
// responder atrasada logo depois de um saque, vale o maior (e o botão não oferece o mesmo saque de novo)
const jaSacado = new Map();
function maisNovo(conta, lido) {
  const visto = jaSacado.get(conta);
  const v = lido === null ? visto ?? null : visto !== undefined && visto > lido ? visto : lido;
  if (v !== null) jaSacado.set(conta, v);
  return v;
}

async function consultar() {
  const c = $('c-endereco').value.trim();
  if (!ehEndereco(c)) { $('c-endereco').focus(); return; }
  const [r, e] = await Promise.all([pedir(`/api/conta/${c.toLowerCase()}`), estado(true)]);
  atual = { conta: r.conta, destino: r.destino, estado: e, sacado: null };
  $('c-resultado').classList.remove('oculto');
  grao4('c-minerado', r.minerado);
  $('c-blocos').textContent = inteiro(r.blocos);
  // os quatro números são do endereço que RECEBE (a carteira ligada, se houver)
  const confirmado = BigInt(r.noDestinoPublicado);
  // o "acumulado" do destino só soma no momento do registro; para quem minera direto na própria
  // carteira, o minerado inclui também os blocos depois do último registro
  let acumulado = BigInt(r.noDestinoAcumulado);
  if (r.destino === r.conta && BigInt(r.minerado) > acumulado) acumulado = BigInt(r.minerado);
  let sacado = null;
  if (e.contrato) sacado = await pedir(`/api/saldo/${r.destino}`).then((s) => BigInt(s.sacado)).catch(() => null);
  if (sacado === null && e.contrato && RPC_PUBLICA[e.chainId]) {
    try {
      const leitor = createPublicClient({ transport: http(RPC_PUBLICA[e.chainId]) });
      sacado = await leitor.readContract({ address: e.contrato, abi, functionName: 'sacado', args: [r.destino] });
    } catch { sacado = null; }
  }
  if (e.contrato) sacado = maisNovo(r.destino, sacado);
  const pendente = acumulado > confirmado ? acumulado - confirmado : 0n;
  grao4('c-pendente', pendente);
  grao4('c-disponivel', sacado === null ? confirmado : confirmado > sacado ? confirmado - sacado : 0n);
  grao4('c-sacado', sacado);
  atual.sacado = sacado;
  atual.disponivel = sacado === null ? null : confirmado > sacado ? confirmado - sacado : 0n;
  // quando o pendente libera: cada registro que espera libera a diferença para o anterior
  const lib = (r.liberacoes || []).map((x) => ({ ...x, total: BigInt(x.total) }));
  let antes = confirmado, prox = null;
  for (const x of lib) { if (x.total > antes) { prox = prox || { valor: x.total - antes, quando: x.validaEm }; } if (x.total > antes) antes = x.total; }
  const foraDeRegistro = acumulado > antes ? acumulado - antes : 0n;
  const cadaH = e.registroACadaMin ? Math.round(e.registroACadaMin / 60) : null;
  $('c-pendente-quando').textContent = prox
    ? t(`${formatarGrao(prox.valor, 4)} liberam em ${hora(prox.quando)}`, `${formatarGrao(prox.valor, 4)} unlock at ${hora(prox.quando)}`) + (foraDeRegistro > 0n ? t(`; o resto entra no próximo registro${cadaH ? (cadaH === 1 ? ' (a cada hora)' : ` (a cada ${cadaH} h)`) : ''}`, `; the rest goes into the next registration${cadaH ? (cadaH === 1 ? ' (every hour)' : ` (every ${cadaH} h)`) : ''}`) : '')
    : pendente > 0n ? t(`entram no próximo registro${cadaH ? (cadaH === 1 ? ' (a cada hora)' : ` (a cada ${cadaH} h)`) : ''} e confirmam 500 blocos (8h20) depois`, `go into the next registration${cadaH ? (cadaH === 1 ? ' (every hour)' : ` (every ${cadaH} h)`) : ''} and confirm 500 blocks (8h20) later`) : t('nada esperando', 'nothing waiting');
  $('c-epoca').textContent = e.epoca
    ? t(`Registro em vigor no contrato: #${e.epoca.numero}, valendo desde ${hora(e.epoca.validaEm)}.`, `Valid registration in the contract: #${e.epoca.numero}, valid since ${hora(e.epoca.validaEm)}.`) + (lib.length ? t(` ${lib.length} registro(s) esperando confirmar.`, ` ${lib.length} registration(s) waiting to confirm.`) : '')
    : (lib.length ? t(`O primeiro registro já foi proposto e confirma em ${hora(lib[0].validaEm)}.`, `The first registration has been proposed and confirms at ${hora(lib[0].validaEm)}.`) : t('Nenhum registro no contrato ainda.', 'No registration in the contract yet.'));
  const local = ehIdentidadeLocal(r.conta);
  const ligado = r.destino !== r.conta;
  $('c-vincular').classList.toggle('oculto', !(local && !ligado));
  $('c-destino-texto').textContent = ligado
    ? t(`Esta identidade está ligada à carteira ${r.destino}. O saque vai para ela.`, `This identity is linked to wallet ${r.destino}. Withdrawals go there.`)
    : local
      ? t(`O saque vai para a carteira deste navegador (${r.conta}). Se preferir receber na MetaMask, ligue a ela (acima).`, `Withdrawals go to this browser's wallet (${r.conta}). If you prefer to receive in MetaMask, link it (above).`)
      : t(`O saque vai para ${r.destino}.`, `Withdrawals go to ${r.destino}.`);
  await verSaqueGratis();
  await verSaqueAuto().catch(() => {});
  if (carteira) await verSaque();
}

// ---- saque sem taxa: o Grão paga (servidor/src/patrocinio.js); o GRAO vai sempre para o destino
async function verSaqueGratis() {
  const b = $('c-sacar-gratis');
  b.classList.add('oculto');
  if (!atual || !atual.estado.contrato || !atual.disponivel || atual.disponivel <= 0n) return;
  const tx = await pedir(`/api/taxas?conta=${atual.destino}`).catch(() => null);
  if (!tx || !tx.ativo) return;
  if (tx.saquesHoje >= tx.saquesPorDia) {
    $('c-saque-status').textContent = t(`Você já usou os ${tx.saquesPorDia} saques sem taxa de hoje. Amanhã libera de novo, ou saque pela sua carteira pagando a taxa.`, `You already used today's ${tx.saquesPorDia} fee-free withdrawals. It resets tomorrow, or withdraw with your wallet paying the fee.`);
    return;
  }
  b.textContent = t(`Sacar ${formatarGrao(atual.disponivel, 4)} GRAO sem taxa`, `Withdraw ${formatarGrao(atual.disponivel, 4)} GRAO without fee`);
  b.classList.remove('oculto');
}

$('c-sacar-gratis').onclick = async () => {
  const st = $('c-saque-status');
  const b = $('c-sacar-gratis');
  b.disabled = true;
  try {
    st.textContent = t('Enviando o saque (o Grão paga a taxa)…', 'Sending the withdrawal (Grão pays the fee)…');
    const destino = atual.destino, antes = atual.sacado;
    const r = await pedir('/api/sacar-sem-taxa', { conta: destino });
    let fim = null;
    for (let i = 0; i < 60 && fim === null; i++) {
      const s = await pedir(`/api/taxas/tx/${r.tx}`).catch(() => null);
      if (s && s.estado !== 'enviada') fim = s.estado === 'ok';
      else await new Promise((ok) => setTimeout(ok, 2000));
    }
    if (fim && antes !== null) maisNovo(destino, antes + BigInt(r.valor));
    await consultar().catch(() => {});
    st.textContent = fim === true ? t(`Saque feito! ${formatarGrao(r.valor, 4)} GRAO foram para ${atual.destino}.`, `Withdrawal done! ${formatarGrao(r.valor, 4)} GRAO went to ${atual.destino}.`)
      : fim === false ? t('A rede recusou o saque (normalmente porque saiu um registro novo nessa hora). Clique em Consultar e tente de novo.', 'The network rejected the withdrawal (usually because a new registration came out at that moment). Click Look up and try again.')
      : t('O saque foi enviado, mas a confirmação está demorando. Confira daqui a pouco clicando em Consultar.', 'The withdrawal was sent, but the confirmation is taking a while. Check again in a moment by clicking Look up.');
    const url = exploradorTx(atual.estado.chainId, r.tx);
    if (url) { const a = document.createElement('a'); a.href = url; a.rel = 'noopener'; a.textContent = t('Ver na rede', 'View on chain'); st.append(' ', a); }
    atualizarSaldo(fim === true && destino === (enderecoLocal() || '').toLowerCase());
  } catch (e) {
    st.textContent = t('Saque sem taxa não realizado: ', 'Fee-free withdrawal failed: ') + erroTxt(e.message);
  } finally { b.disabled = false; }
};

// ---- saque automático (servidor/src/patrocinio.js): o servidor saca sozinho depois de cada registro
async function verSaqueAuto() {
  const caixa = $('c-auto-caixa');
  $('c-auto').classList.add('oculto');
  if (!atual || !atual.estado.contrato) return;
  const [tx, s] = await Promise.all([pedir(`/api/taxas?conta=${atual.destino}`).catch(() => null), pedir(`/api/saque-auto/${atual.destino}`)]);
  // ligado aparece sempre (para poder desligar); para ligar, a taxa grátis tem que estar ativa
  if (!s.ativo || (!s.ligado && !(tx && tx.ativo))) return;
  atual.auto = s;
  caixa.checked = s.ligado;
  $('c-auto-minimo').textContent = formatarGrao(s.minimo, 0);
  $('c-auto').classList.remove('oculto');
}

// assina com a carteira deste navegador, se for ela que recebe; senão pela MetaMask (conta que recebe)
async function assinarAuto(conta, ligar, quando) {
  if (ehIdentidadeLocal(conta) && estaTrancada()) throw new Error(t('a carteira deste navegador está trancada: digite a senha na página Carteira', 'this browser\'s wallet is locked: type the password on the Wallet page'));
  const local = await assinarSaqueAuto(conta, ligar, quando);
  if (local) return local;
  if (!window.ethereum) throw new Error(t(`só a carteira ${curto(conta)} pode mudar isso. Abra o site no navegador onde ela está, ou conecte a MetaMask com essa conta.`, `only wallet ${curto(conta)} can change this. Open the site in the browser that has it, or connect MetaMask with that account.`));
  const contas = await window.ethereum.request({ method: 'eth_requestAccounts' });
  const c = contas.find((x) => x.toLowerCase() === conta.toLowerCase());
  if (!c) throw new Error(t(`a MetaMask está na conta ${curto(contas[0] || '')}; troque para ${curto(conta)} e tente de novo.`, `MetaMask is on account ${curto(contas[0] || '')}; switch to ${curto(conta)} and try again.`));
  const msg = `Grão: ${ligar ? 'ligar' : 'desligar'} o saque automático de ${conta.toLowerCase()} (pedido ${quando})`;
  const hex = '0x' + Array.from(new TextEncoder().encode(msg), (b) => b.toString(16).padStart(2, '0')).join('');
  return window.ethereum.request({ method: 'personal_sign', params: [hex, c] });
}

$('c-auto-caixa').onchange = async () => {
  const caixa = $('c-auto-caixa');
  const st = $('c-auto-status');
  const ligar = caixa.checked;
  caixa.disabled = true;
  try {
    st.textContent = t('Assine a mensagem…', 'Sign the message…');
    const quando = Math.floor(Date.now() / 1000);
    const assinatura = await assinarAuto(atual.destino, ligar, quando);
    const r = await pedir('/api/saque-auto', { conta: atual.destino, ligar, quando, assinatura });
    caixa.checked = r.ligado;
    st.textContent = r.ligado
      ? t(`Ligado! A partir do próximo registro, o GRAO de ${curto(atual.destino)} é sacado sozinho quando passar de ${formatarGrao(r.minimo, 0)}.`, `On! From the next registration, the GRAO of ${curto(atual.destino)} is withdrawn on its own once it passes ${formatarGrao(r.minimo, 0)}.`)
      : t('Desligado. Os saques voltam a ser só quando você clicar.', 'Off. Withdrawals happen only when you click again.');
  } catch (e) {
    caixa.checked = !ligar;
    st.textContent = e.code === 4001 ? t('Cancelado na carteira.', 'Cancelled in the wallet.') : t('Não deu certo: ', 'It did not work: ') + erroTxt(e.message);
  } finally { caixa.disabled = false; }
};

$('c-consultar').onclick = () => consultar().catch((e) => alert(e.message));
$('c-endereco').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') $('c-consultar').click(); });

$('c-vincular-botao').onclick = async () => {
  const destino = $('c-destino').value.trim();
  const st = $('c-vincular-status');
  if (!ehEndereco(destino)) { st.textContent = t('Endereço inválido.', 'Invalid address.'); return; }
  try {
    const { proxima } = await pedir(`/api/vinculo/${atual.conta}`);
    const assinatura = await assinarVinculo(atual.conta, destino, proxima);
    await pedir('/api/vincular', { conta: atual.conta, destino, assinatura, ordem: proxima });
    st.textContent = t('Pronto! Tudo o que esta identidade minerou vai para essa carteira a partir do próximo registro no contrato.', 'Done! Everything this identity mined goes to that wallet from the next registration in the contract on.');
    await consultar();
  } catch (e) { st.textContent = t('Não deu certo: ', 'It did not work: ') + erroTxt(e.message); }
};

async function trocarRede(chainId) {
  const hex = '0x' + chainId.toString(16);
  try {
    await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] });
  } catch (e) {
    if (e.code === 4902 && REDES[chainId]) await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [REDES[chainId]] });
    else throw e;
  }
}

$('c-conectar').onclick = async () => {
  const st = $('c-saque-status');
  if (!window.ethereum) { st.textContent = t('Nenhuma carteira encontrada neste navegador. Instale a MetaMask (ou abra este site pelo navegador do app da carteira).', 'No wallet found in this browser. Install MetaMask (or open this site in your wallet app\'s browser).'); return; }
  try {
    const [conta] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    const e = await estado();
    const rede = Number(await window.ethereum.request({ method: 'eth_chainId' }));
    if (rede !== e.chainId) await trocarRede(e.chainId);
    carteira = {
      conta,
      leitor: createPublicClient({ transport: custom(window.ethereum) }),
    };
    $('c-conectar').textContent = t('Conectado: ', 'Connected: ') + curto(conta);
    $('c-adicionar').classList.remove('oculto');
    if (atual) await verSaque();
  } catch (e) { st.textContent = t('Não foi possível conectar: ', 'Could not connect: ') + (e.shortMessage || e.message); }
};

let saque = null;
async function verSaque() {
  const st = $('c-saque-status');
  saque = null;
  $('c-sacar').classList.add('oculto');
  if (!atual || !atual.estado.contrato) { st.textContent = t('O contrato ainda não foi publicado.', 'The contract has not been deployed yet.'); return; }
  const p = await pedir(`/api/prova/${atual.destino}`).catch(() => null);
  if (!p || !p.prova) { st.textContent = t('Ainda não há nada confirmado no contrato para essa carteira. O que você minera entra num registro e confirma 500 blocos (8h20) depois.', 'Nothing is confirmed in the contract for this wallet yet. What you mine goes into a registration and confirms 500 blocks (8h20) later.'); return; }
  const ja = maisNovo(atual.destino, await carteira.leitor.readContract({ address: atual.estado.contrato, abi, functionName: 'sacado', args: [atual.destino] }));
  const disponivel = BigInt(p.total) - ja;
  if (disponivel <= 0n) { st.textContent = t(`Nada novo para sacar. Você já sacou ${formatarGrao(ja, 4)} GRAO; o pendente fica disponível quando confirmar.`, `Nothing new to withdraw. You already withdrew ${formatarGrao(ja, 4)} GRAO; the pending amount becomes available when it confirms.`); return; }
  saque = p;
  $('c-sacar').textContent = t(`Sacar ${formatarGrao(disponivel, 4)} GRAO`, `Withdraw ${formatarGrao(disponivel, 4)} GRAO`);
  $('c-sacar').classList.remove('oculto');
  st.textContent = carteira.conta.toLowerCase() === atual.destino ? '' : t(`Você vai pagar a taxa com ${curto(carteira.conta)}, mas o GRAO vai para ${curto(atual.destino)}.`, `You will pay the fee with ${curto(carteira.conta)}, but the GRAO goes to ${curto(atual.destino)}.`);
}

/**
 * Manda a transação de saque direto pela carteira, com o mínimo de campos (a carteira preenche
 * gás e nonce). Antes, pede a conta de novo e confere a rede: depois de trocar de rede, algumas
 * versões da MetaMask perdem a permissão do site e recusam com o código 4100. Nesse caso pede
 * a permissão outra vez e tenta de novo, uma vez.
 */
async function enviarSaque() {
  const e = await estado();
  let [conta] = await window.ethereum.request({ method: 'eth_requestAccounts' });
  const rede = Number(await window.ethereum.request({ method: 'eth_chainId' }));
  if (rede !== e.chainId) await trocarRede(e.chainId);
  const data = encodeFunctionData({ abi, functionName: 'sacar', args: [atual.destino, BigInt(saque.total), saque.prova] });
  const tx = { from: conta, to: e.contrato, data };
  try {
    return await window.ethereum.request({ method: 'eth_sendTransaction', params: [tx] });
  } catch (err) {
    if (err.code !== 4100) throw err;
    await window.ethereum.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] });
    [conta] = await window.ethereum.request({ method: 'eth_accounts' });
    return await window.ethereum.request({ method: 'eth_sendTransaction', params: [{ ...tx, from: conta }] });
  }
}

$('c-sacar').onclick = async () => {
  const st = $('c-saque-status');
  const b = $('c-sacar');
  b.disabled = true;
  let hash = null;
  const mostrar = (texto) => {
    st.textContent = texto;
    const url = hash && exploradorTx(atual.estado.chainId, hash);
    if (url) { const a = document.createElement('a'); a.href = url; a.rel = 'noopener'; a.textContent = t('Ver na rede', 'View on chain'); st.append(' ', a); }
  };
  try {
    st.textContent = t('Confirme na sua carteira…', 'Confirm in your wallet…');
    const lerSacado = () => carteira.leitor.readContract({ address: atual.estado.contrato, abi, functionName: 'sacado', args: [atual.destino] });
    const antes = await lerSacado();
    // a prova só vale para a raiz em vigor: se saiu um registro novo desde que a página buscou a prova,
    // o contrato recusaria o saque (e a taxa seria perdida). Busca a prova nova antes (auditoria M6).
    const raizAtual = (await carteira.leitor.readContract({ address: atual.estado.contrato, abi, functionName: 'registroEmVigor' }))[3];
    if (raizAtual.toLowerCase() !== String(saque.raiz).toLowerCase()) {
      await verSaque();
      if (!saque || raizAtual.toLowerCase() !== String(saque.raiz).toLowerCase()) {
        st.textContent = t('Um registro novo está saindo agora no contrato. Espere um minuto e clique em Consultar de novo.', 'A new registration is coming out in the contract right now. Wait a minute and click Look up again.');
        return;
      }
      st.textContent = t('Saiu um registro novo: atualizei a prova. Confirme na sua carteira…', 'A new registration came out: the proof was updated. Confirm in your wallet…');
    }
    const destino = atual.destino, total = BigInt(saque.total);
    hash = await enviarSaque();
    if (!hash || !/^0x[0-9a-f]{64}$/i.test(hash)) throw new Error(t('a carteira não devolveu a transação', 'the wallet did not return the transaction'));
    mostrar(t('Enviado, esperando a rede confirmar…', 'Sent, waiting for the network to confirm…'));
    // Confere no próprio contrato: o recibo pela carteira às vezes falha mesmo com o saque feito.
    let resultado = null;
    for (let i = 0; i < 40 && !resultado; i++) {
      try {
        const r = await carteira.leitor.getTransactionReceipt({ hash });
        if (r) resultado = r.status;
      } catch {}
      if (!resultado && (await lerSacado().catch(() => antes)) > antes) resultado = 'success';
      if (!resultado) await new Promise((ok) => setTimeout(ok, 3000));
    }
    if (resultado === 'success') { maisNovo(destino, total); atualizarSaldo(destino === (enderecoLocal() || '').toLowerCase()); }
    await consultar().catch(() => {}); // atualiza os números e o botão
    if (resultado === 'success') mostrar(t('Saque feito! O GRAO já está na sua carteira.', 'Withdrawal done! The GRAO is in your wallet.'));
    else if (resultado) { await verSaque().catch(() => {}); mostrar(t('A rede recusou o saque (normalmente porque saiu um registro novo bem nessa hora). Nada foi descontado além da taxa; a prova já foi atualizada, é só clicar em Sacar de novo.', 'The network rejected the withdrawal (usually because a new registration came out at that exact moment). Nothing was charged except the fee; the proof is already updated, just click Withdraw again.')); }
    else mostrar(t('O saque foi enviado, mas a confirmação está demorando. Confira daqui a pouco clicando em Consultar.', 'The withdrawal was sent, but the confirmation is taking a while. Check again in a moment by clicking Look up.'));
  } catch (e) {
    st.textContent = e.code === 4001
      ? t('Saque cancelado na carteira.', 'Withdrawal cancelled in the wallet.')
      : t('Saque não realizado: ', 'Withdrawal failed: ') + (e.shortMessage || e.message) + (e.code === 4100 ? t(' Abra a MetaMask, verifique se este site está conectado à sua conta e tente de novo.', ' Open MetaMask, check that this site is connected to your account and try again.') : '');
  } finally { b.disabled = false; }
};

$('c-adicionar').onclick = async () => {
  const e = await estado();
  await window.ethereum.request({ method: 'wallet_watchAsset', params: { type: 'ERC20', options: { address: e.contrato, symbol: 'GRAO', decimals: 18 } } }).catch(() => {});
};

iniciarCarteiraNavegador({
  quandoMudar: (end) => {
    if (!end) return;
    $('c-endereco').value = end.toLowerCase();
    consultar().catch(() => {});
  },
});

const salva = contaSalva() || enderecoLocal();
if (salva) { $('c-endereco').value = salva.toLowerCase(); consultar().catch(() => {}); }
