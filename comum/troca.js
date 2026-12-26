// Troca ETH <-> GRAO direto na pool da Uniswap v4 (rede Base), sem depender do roteador do site
// da Uniswap. Usado pela página Trocar (site-src/js/pagina-trocar.js) e pelos testes.
//
// Contratos oficiais da Uniswap na Base (os mesmos que o app.uniswap.org usa):
//   - V4Quoter: simula a troca e diz quanto sai (só leitura);
//   - Universal Router: faz a troca (comando V4_SWAP + SWEEP para devolver ETH que sobrar);
//   - Permit2: autorização de gasto de GRAO na venda (Permit2.approve para o Universal Router, em
//     cada venda: só o valor dela e por 1 hora).
// A pool: ETH (moeda 0, endereço zero) / GRAO (moeda 1), tarifa 0,9% (9000), tickSpacing 90, sem hook.
import { encodeAbiParameters, encodeFunctionData, keccak256, parseAbi, parseAbiParameters } from 'viem';

export const UNISWAP = {
  8453: {
    quoter: '0x0d5e0f971ed27fbff6c2837bf31316121532048d',
    router: '0x6ff5693b99212da76ad316178a184ab56d299b43',
    permit2: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
    stateView: '0xA3c0c9b65baD0b08107Aa264b0f3dB444b867A71',
  },
};
export const ETH = '0x0000000000000000000000000000000000000000';
export const TARIFA = 9000;
export const TICK_SPACING = 90;

export function chavePool(grao) {
  return { currency0: ETH, currency1: grao, fee: TARIFA, tickSpacing: TICK_SPACING, hooks: ETH };
}

/** Identificador da pool no PoolManager (keccak256 da chave). */
export function idPool(grao) {
  const k = chavePool(grao);
  return keccak256(encodeAbiParameters(parseAbiParameters('address, address, uint24, int24, address'), [k.currency0, k.currency1, k.fee, k.tickSpacing, k.hooks]));
}

/** Preço atual da pool em GRAO por ETH (número), lido do StateView. */
export async function precoAtual(leitor, chainId, grao) {
  const [sqrt] = await leitor.readContract({
    address: UNISWAP[chainId].stateView, abi: parseAbi(['function getSlot0(bytes32) view returns (uint160, int24, uint24, uint24)']),
    functionName: 'getSlot0', args: [idPool(grao)],
  });
  const r = Number(sqrt) / 2 ** 96;
  return r * r;
}

export const abiQuoter = parseAbi([
  'struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }',
  'struct QuoteExactSingleParams { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }',
  'function quoteExactInputSingle(QuoteExactSingleParams params) returns (uint256 amountOut, uint256 gasEstimate)',
]);
export const abiRouter = parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline) payable']);
export const abiErc20 = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 value) returns (bool)',
]);
export const abiPermit2 = parseAbi([
  'function allowance(address user, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)',
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
]);

const MAX_UINT256 = 2n ** 256n - 1n;
const MAX_UINT128 = 2n ** 128n - 1n;

/** Simula a troca no V4Quoter. compra = true: ETH -> GRAO; false: GRAO -> ETH. Devolve o que sai (wei). */
export async function cotar(leitor, chainId, grao, compra, valor) {
  const u = UNISWAP[chainId];
  if (!u) throw new Error('rede sem troca');
  if (valor <= 0n || valor > MAX_UINT128) throw new Error('valor inválido');
  try {
    const { result } = await leitor.simulateContract({
      address: u.quoter, abi: abiQuoter, functionName: 'quoteExactInputSingle',
      args: [{ poolKey: chavePool(grao), zeroForOne: compra, exactAmount: valor, hookData: '0x' }],
    });
    return result[0];
  } catch (e) {
    // NotEnoughLiquidity(poolId) (0x7a5ed734): a pool não tem o bastante para trocar esse valor inteiro
    if (/7a5ed734/i.test(String(e?.message) + String(e?.cause?.message) + String(e?.cause?.data))) throw Object.assign(new Error('a pool não tem liquidez para esse valor'), { semLiquidez: true });
    throw e;
  }
}

/** Mínimo aceito com a tolerância (bps = centésimos de %: 300 = 3%). */
export function minimoCom(saida, bps) {
  return (saida * BigInt(10000 - bps)) / 10000n;
}

/** Quantos % abaixo do preço atual da pool sai a troca (null se o preço não foi lido: aí não se troca). */
export function impactoDe(compra, valor, saida, spot) {
  if (!Number.isFinite(spot) || spot <= 0 || saida <= 0n) return null;
  const porEth = compra ? Number(saida) / Number(valor) : Number(valor) / Number(saida);
  return Math.max(0, (compra ? 1 - porEth / spot : 1 - spot / porEth) * 100);
}

/**
 * Transação da troca no Universal Router: { to, data, value }.
 * Compra: manda o ETH junto (value) e o SWEEP devolve ao remetente o ETH que a pool não usar.
 * Venda: o router puxa o GRAO pelo Permit2 (precisa da autorização antes, ver passosVenda).
 */
export function txTroca({ chainId, grao, compra, valor, minimo, prazo }) {
  const u = UNISWAP[chainId];
  const SWAP_EXACT_IN_SINGLE = 0x06, SETTLE_ALL = 0x0c, TAKE_ALL = 0x0f;
  const V4_SWAP = 0x10, SWEEP = 0x04;
  const entra = compra ? ETH : grao, sai = compra ? grao : ETH;
  const acoes = '0x' + [SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL].map((x) => x.toString(16).padStart(2, '0')).join('');
  const params = [
    encodeAbiParameters(
      parseAbiParameters('((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, bytes hookData)'),
      [{ poolKey: chavePool(grao), zeroForOne: compra, amountIn: valor, amountOutMinimum: minimo, hookData: '0x' }],
    ),
    encodeAbiParameters(parseAbiParameters('address, uint256'), [entra, valor]),
    encodeAbiParameters(parseAbiParameters('address, uint256'), [sai, minimo]),
  ];
  const comandos = [V4_SWAP];
  const entradas = [encodeAbiParameters(parseAbiParameters('bytes, bytes[]'), [acoes, params])];
  if (compra) {
    // ETH que sobrar volta para quem chamou (address(1) = MSG_SENDER no Universal Router)
    comandos.push(SWEEP);
    entradas.push(encodeAbiParameters(parseAbiParameters('address, address, uint256'), [ETH, '0x0000000000000000000000000000000000000001', 0n]));
  }
  const cmd = '0x' + comandos.map((x) => x.toString(16).padStart(2, '0')).join('');
  return {
    to: u.router,
    data: encodeFunctionData({ abi: abiRouter, functionName: 'execute', args: [cmd, entradas, BigInt(prazo)] }),
    value: compra ? valor : 0n,
  };
}

/**
 * Autorizações que faltam para vender `valor` GRAO: lista de { tipo, tx } (0, 1 ou 2 itens).
 * 1) GRAO.approve(Permit2): o contrato do GRAO já dá essa sozinho, então na prática nunca é pedida;
 * 2) Permit2.approve(GRAO, router, só o valor desta venda, por 1 hora).
 */
export async function passosVenda(leitor, chainId, grao, conta, valor, agora) {
  const u = UNISWAP[chainId];
  const passos = [];
  const a1 = await leitor.readContract({ address: grao, abi: abiErc20, functionName: 'allowance', args: [conta, u.permit2] });
  if (a1 < valor) {
    passos.push({ tipo: 'grao', tx: { to: grao, data: encodeFunctionData({ abi: abiErc20, functionName: 'approve', args: [u.permit2, MAX_UINT256] }), value: 0n } });
  }
  const [qtd, vence] = await leitor.readContract({ address: u.permit2, abi: abiPermit2, functionName: 'allowance', args: [conta, grao, u.router] });
  if (qtd < valor || Number(vence) < agora + 600) {
    const expira = agora + 3600;
    passos.push({ tipo: 'permit2', tx: { to: u.permit2, data: encodeFunctionData({ abi: abiPermit2, functionName: 'approve', args: [grao, u.router, valor, expira] }), value: 0n } });
  }
  return passos;
}
