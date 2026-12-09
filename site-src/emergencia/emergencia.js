// Saque de emergência: funciona sem o servidor do Grão. Precisa só de:
//  1. o arquivo público do último registro (grao-registro-*.json), que fica guardado também fora da VPS;
//  2. uma carteira (MetaMask) para mandar a transação.
// A página reconstrói a árvore de Merkle a partir dos saldos, confere que a raiz é a mesma que está
// gravada no contrato e manda o saque direto para o contrato. Sem a carteira, mostra os dados para
// colar no explorador da rede ("Write Contract" → sacar).
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { encodeFunctionData, decodeFunctionResult, parseAbi, formatUnits } from 'viem';

const abi = parseAbi([
  'function sacar(address conta, uint256 total, bytes32[] prova)',
  'function sacado(address) view returns (uint256)',
  // o registro em vigor (uma proposta só vale depois da espera de 500 blocos)
  'function registroEmVigor() view returns (uint64 epoca_, uint64 blocos_, uint256 distribuido_, bytes32 raiz_, bytes32 hashBloco_)',
]);
const REDES = {
  8453: { nome: 'Base', rpc: 'https://mainnet.base.org', explorador: 'https://basescan.org', blockscout: 'https://base.blockscout.com', add: { chainId: '0x2105', chainName: 'Base', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://mainnet.base.org'], blockExplorerUrls: ['https://basescan.org'] } },
  84532: { nome: 'Base Sepolia (testes)', rpc: 'https://sepolia.base.org', explorador: 'https://sepolia.basescan.org', blockscout: 'https://base-sepolia.blockscout.com', add: { chainId: '0x14a34', chainName: 'Base Sepolia', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://sepolia.base.org'], blockExplorerUrls: ['https://sepolia.basescan.org'] } },
};

const $ = (id) => document.getElementById(id);
const grao = (v) => Number(formatUnits(BigInt(v), 18)).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
let registro = null, arvore = null, rede = null, pedido = null;

function status(id, texto, tipo = '') { const e = $(id); e.textContent = texto; e.className = 'status ' + tipo; }

/** Lê o contrato por uma RPC pública (não precisa de carteira nem do servidor do Grão). */
async function ler(funcao, args = []) { return lerEm(rede.rpc, registro.contrato, funcao, args); }
async function lerEm(rpc, contrato, funcao, args = []) {
  const r = await fetch(rpc, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: contrato, data: encodeFunctionData({ abi, functionName: funcao, args }) }, 'latest'] }),
  }).then((x) => x.json());
  if (r.error) throw new Error(r.error.message);
  return decodeFunctionResult({ abi, functionName: funcao, data: r.result });
}

async function carregar(texto, origem) {
  try {
    const r = JSON.parse(texto);
    // v1 e v2 têm os mesmos saldos e a mesma raiz; o v2 (desde o registro 4) só traz também o diário
    if (!/^grao-registro-v[12]$/.test(r.formato) || !Array.isArray(r.saldos)) throw new Error('não é um arquivo de registro do Grão');
    const a = StandardMerkleTree.of(r.saldos, ['address', 'uint256']);
    if (a.root !== r.raiz) throw new Error('os saldos do arquivo não formam a raiz que ele diz ter: arquivo corrompido ou adulterado');
    registro = r; arvore = a; rede = REDES[r.chainId];
    $('passo3').hidden = true; status('s-conta', ''); status('s-saque', '');
    status('s-rede', 'Consultando o contrato…');
    if (!rede) throw new Error('rede desconhecida: ' + r.chainId);
    status('s-arquivo', `Registro #${r.registro} (${origem}): ${r.saldos.length} endereços, ${rede.nome}. Raiz conferida a partir dos saldos.`, 'ok');
    $('passo2').hidden = false;
    try {
      const [epoca, , , raiz] = await ler('registroEmVigor');
      if (raiz === r.raiz) status('s-rede', `Confere com o contrato: este é o registro em vigor (#${epoca}).`, 'ok');
      else status('s-rede', `Atenção: o contrato está no registro #${epoca} e este arquivo é o #${r.registro}. O saque só funciona com o arquivo do registro em vigor; procure o mais novo.`, 'erro');
    } catch (e) {
      status('s-rede', 'Não consegui consultar o contrato agora (' + e.message + '). Dá para continuar, a carteira confere de novo.', '');
    }
  } catch (e) {
    registro = null; $('passo2').hidden = true; $('passo3').hidden = true; status('s-rede', '');
    status('s-arquivo', 'Arquivo não aceito: ' + e.message, 'erro');
  }
}

$('arquivo').onchange = async () => { const f = $('arquivo').files[0]; if (f) carregar(await f.text(), f.name); };
$('baixar').onclick = async () => {
  status('s-arquivo', 'Baixando…');
  try { carregar(await fetch($('url').value.trim()).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }), 'baixado'); }
  catch (e) { status('s-arquivo', 'Não consegui baixar desse endereço (' + e.message + '). Use o arquivo guardado.', 'erro'); }
};

$('gerar').onclick = async () => {
  const conta = $('conta').value.trim().toLowerCase();
  $('passo3').hidden = true; pedido = null;
  if (!/^0x[0-9a-f]{40}$/.test(conta)) { status('s-conta', 'Endereço inválido.', 'erro'); return; }
  let achado = null;
  for (const [i, v] of arvore.entries()) if (v[0].toLowerCase() === conta) achado = { total: String(v[1]), prova: arvore.getProof(i) };
  if (!achado) { status('s-conta', 'Esse endereço não está neste registro: não tem GRAO registrado para sacar.', 'erro'); return; }
  let ja = null;
  try { ja = await ler('sacado', [conta]); } catch {}
  const falta = ja === null ? null : BigInt(achado.total) - ja;
  pedido = { conta, ...achado };
  status('s-conta', `Direito total: ${grao(achado.total)} GRAO` + (ja === null ? '' : ` · já sacado: ${grao(ja)} · disponível agora: ${grao(falta > 0n ? falta : 0n)} GRAO`), falta === 0n ? '' : 'ok');
  $('m-contrato').textContent = registro.contrato;
  $('m-conta').textContent = conta;
  $('m-total').textContent = achado.total;
  $('m-prova').textContent = JSON.stringify(achado.prova);
  $('m-link').href = `${rede.blockscout}/address/${registro.contrato}?tab=write_contract`;
  $('sacar').disabled = falta === 0n;
  if (falta === 0n) status('s-saque', 'Nada a sacar: tudo o que este registro libera já foi sacado.');
  else status('s-saque', '');
  $('passo3').hidden = false;
};

$('sacar').onclick = async () => {
  if (!window.ethereum) { status('s-saque', 'Nenhuma carteira neste navegador. Abra esta página no navegador do app da MetaMask, ou use os dados abaixo no explorador.', 'erro'); return; }
  const b = $('sacar'); b.disabled = true;
  try {
    status('s-saque', 'Confirme na carteira…');
    let [de] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    const hex = '0x' + registro.chainId.toString(16);
    if (Number(await window.ethereum.request({ method: 'eth_chainId' })) !== registro.chainId) {
      try { await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] }); }
      catch (e) { if (e.code === 4902) await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [rede.add] }); else throw e; }
      [de] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    }
    const data = encodeFunctionData({ abi, functionName: 'sacar', args: [pedido.conta, BigInt(pedido.total), pedido.prova] });
    const hash = await window.ethereum.request({ method: 'eth_sendTransaction', params: [{ from: de, to: registro.contrato, data }] });
    status('s-saque', 'Enviado, esperando a rede confirmar… ' + hash);
    for (let i = 0; i < 60; i++) {
      const r = await window.ethereum.request({ method: 'eth_getTransactionReceipt', params: [hash] }).catch(() => null);
      if (r) {
        const ok = r.status === '0x1';
        status('s-saque', ok ? 'Saque feito! O GRAO já está na carteira ' + pedido.conta : 'A rede recusou o saque (nada foi descontado). Confira se este é o registro em vigor e se ainda há saldo a sacar.', ok ? 'ok' : 'erro');
        if (ok) setTimeout(() => $('gerar').click(), 4000); // atualiza o saldo (a RPC pública demora uns segundos)
        const a = document.createElement('a'); a.href = `${rede.explorador}/tx/${hash}`; a.textContent = ' Ver na rede'; a.rel = 'noopener'; $('s-saque').append(a);
        return;
      }
      await new Promise((ok) => setTimeout(ok, 3000));
    }
    status('s-saque', 'Enviado, mas a confirmação está demorando. Transação: ' + hash);
  } catch (e) {
    status('s-saque', e.code === 4001 ? 'Cancelado na carteira.' : 'Não deu certo: ' + (e.shortMessage || e.message), 'erro');
  } finally { b.disabled = false; }
};

// Cópia de reserva (GitHub Pages, fora da VPS): os arquivos de todos os registros ficam ao lado da página,
// em registros/. Pergunta ao contrato qual está em vigor e carrega esse sozinha. No site normal não há
// registros/indice.json e nada acontece. O arquivo não precisa ser confiável: carregar() refaz a raiz
// pelos saldos e compara com a do contrato.
(async () => {
  let ind;
  try { const r = await fetch('registros/indice.json', { cache: 'no-store' }); if (!r.ok) return; ind = await r.json(); } catch { return; }
  const rd = REDES[ind.chainId];
  if (!rd || !/^0x[0-9a-fA-F]{40}$/.test(String(ind.contrato))) return;
  status('s-arquivo', 'Procurando no contrato qual registro está em vigor…');
  try {
    const [epoca] = await lerEm(rd.rpc, ind.contrato, 'registroEmVigor');
    const url = new URL(`registros/${Number(epoca)}.json`, location.href).href;
    const t = await fetch(url, { cache: 'no-store' });
    if (!t.ok) throw new Error(`esta cópia ainda não tem o registro #${epoca}`);
    $('url').value = url;
    await carregar(await t.text(), 'cópia de reserva');
  } catch (e) { status('s-arquivo', 'Não consegui carregar sozinho o registro em vigor (' + e.message + '). Escolha o arquivo guardado ou baixe de um endereço.', 'erro'); }
})();
