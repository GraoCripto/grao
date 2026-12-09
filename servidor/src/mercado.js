// Preço do GRAO na pool da Uniswap (v4, Base), lido direto da rede, mais o dólar para mostrar em R$ e US$.
// - preço: StateView.getSlot0(poolId) → sqrtPriceX96 → quantos GRAO 1 ETH compra (as duas moedas têm 18 casas)
// - ETH em dólar: oráculo da Chainlink ETH/USD na Base
// - dólar em real: cotação PTAX do Banco Central (dados abertos), guardada por 6 horas
// Se alguma leitura falhar, fica o último valor bom; sem nenhum valor, devolve null (a página mostra "—").
import { createPublicClient, http, parseAbiItem } from 'viem';
import { config } from './config.js';
import { totaisDoLivro } from './livro.js';

const env = process.env;
export const POOL_ID = (env.POOL_ID || '0x7de40e4ebc92871c06aa31096de03c1a452efd7b8a6998cef58608dd7fe6b3fc').toLowerCase();
const STATE_VIEW = env.STATE_VIEW || '0xa3c0c9b65bad0b08107aa264b0f3db444b867a71';
const ETH_USD = env.CHAINLINK_ETH_USD || '0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70';
const DESLIGADO = env.MERCADO === 'desligado'; // nos testes isolados (anvil) não existe pool nem oráculo

const cliente = config.rpc ? createPublicClient({ transport: http(config.rpc) }) : null;
const SLOT0 = [parseAbiItem('function getSlot0(bytes32) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)')];
const RODADA = [parseAbiItem('function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)')];

let ultimo = { graoPorEth: null, ethUsd: null, usdBrl: null, precoEm: 0, dolarEm: 0 };
let buscando = null;

async function lerDolar() {
  const hoje = new Date();
  const ini = new Date(hoje.getTime() - 10 * 86400_000);
  const d = (x) => `${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}-${x.getFullYear()}`;
  const url = `https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarPeriodo(dataInicial=@i,dataFinalCotacao=@f)?@i='${d(ini)}'&@f='${d(hoje)}'&$format=json&$select=cotacaoVenda`;
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('PTAX ' + r.status);
  const v = (await r.json()).value;
  const ult = v?.[v.length - 1]?.cotacaoVenda;
  if (!(ult > 1 && ult < 50)) throw new Error('PTAX sem valor');
  return ult;
}

async function atualizar() {
  const agora = Date.now();
  if (cliente && agora - ultimo.precoEm > 50_000) {
    try {
      const [s] = await cliente.readContract({ address: STATE_VIEW, abi: SLOT0, functionName: 'getSlot0', args: [POOL_ID] });
      if (s > 0n) {
        const raiz = Number(s) / 2 ** 96;
        ultimo.graoPorEth = raiz * raiz;
      }
      const f = await cliente.readContract({ address: ETH_USD, abi: RODADA, functionName: 'latestRoundData' });
      const usd = Number(f[1]) / 1e8;
      if (usd > 0) ultimo.ethUsd = usd;
      ultimo.precoEm = agora;
    } catch (e) { console.error('erro ao ler o preço da pool:', e.shortMessage || e.message); ultimo.precoEm = agora - 30_000; }
  }
  if (agora - ultimo.dolarEm > 6 * 3600_000) {
    try { ultimo.usdBrl = await lerDolar(); ultimo.dolarEm = agora; }
    catch (e) { console.error('erro ao ler o dólar:', e.message); ultimo.dolarEm = agora - 5 * 3600_000; }
  }
}

const GRAO = (s) => Number(BigInt(s || '0') / 10n ** 12n) / 1e6; // wei de GRAO → número (6 casas bastam aqui)

export async function mercado() {
  if (!DESLIGADO) {
    buscando ??= atualizar().finally(() => { buscando = null; });
    await buscando;
  }
  const { totais, detentores } = totaisDoLivro();
  const precoEth = ultimo.graoPorEth ? 1 / ultimo.graoPorEth : null;
  const precoUsd = precoEth != null && ultimo.ethUsd ? precoEth * ultimo.ethUsd : null;
  const precoBrl = precoUsd != null && ultimo.usdBrl ? precoUsd * ultimo.usdBrl : null;
  const existe = GRAO(totais.existe);
  const naPool = GRAO(detentores.find((d) => d.pool)?.saldo);
  const contrato = config.contrato;
  return {
    poolId: POOL_ID,
    precoEth, graoPorEth: ultimo.graoPorEth, precoUsd, precoBrl,
    ethUsd: ultimo.ethUsd, usdBrl: ultimo.usdBrl,
    atualizadoEm: ultimo.precoEm ? Math.floor(ultimo.precoEm / 1000) : null,
    emCirculacao: existe, // GRAO fora do contrato (carteiras + pool)
    naPool,
    carteiras: totais.carteiras,
    queimado: GRAO(totais.queimado),
    trocas: (totais.quantidade?.compra || 0) + (totais.quantidade?.venda || 0),
    valorDeMercadoUsd: precoUsd != null ? precoUsd * existe : null,
    valorDeMercadoBrl: precoBrl != null ? precoBrl * existe : null,
    linkTroca: `https://app.uniswap.org/swap?chain=base&inputCurrency=NATIVE&outputCurrency=${contrato}`,
    linkPool: `https://app.uniswap.org/explore/pools/base/${POOL_ID}`,
  };
}
