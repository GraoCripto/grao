// Troca ETH <-> GRAO (comum/troca.js) numa CÓPIA da rede Base (anvil --fork-url): contratos reais da
// Uniswap e a pool real, mas com ETH de mentira das contas de teste do anvil. Nada vai para a rede real.
import assert from 'node:assert/strict';
import { createPublicClient, createWalletClient, http, parseEther, formatEther } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { base } from 'viem/chains';
import { UNISWAP, cotar, minimoCom, txTroca, passosVenda, abiErc20 } from '../comum/troca.js';

const RPC = process.env.RPC_URL;
const GRAO = '0x6c926f07d7f058ba22cc2b2b5ba8632f4b698ade';
const chain = { ...base, rpcUrls: { default: { http: [RPC] } } };
const l = createPublicClient({ chain, transport: http(RPC) });
// contas novas a cada teste (as contas padrão do anvil existem na Base de verdade e podem ter autorizações antigas)
const A = privateKeyToAccount(generatePrivateKey());
const B = privateKeyToAccount(generatePrivateKey());
const w = (conta) => createWalletClient({ chain, transport: http(RPC), account: conta });
const U = UNISWAP[8453];
let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra !== undefined ? ' — ' + extra : '')); console.log('ok  ', nome); ok++; };
const grao = (c) => l.readContract({ address: GRAO, abi: abiErc20, functionName: 'balanceOf', args: [c] });
const eth = (c) => l.getBalance({ address: c });
const agora = async () => Number((await l.getBlock()).timestamp);
async function mandar(conta, tx) {
  const h = await w(conta).sendTransaction({ to: tx.to, data: tx.data, value: tx.value });
  const r = await l.waitForTransactionReceipt({ hash: h });
  return { r, gas: r.gasUsed * r.effectiveGasPrice };
}
async function falha(conta, tx) {
  try { await l.call({ account: conta.address, to: tx.to, data: tx.data, value: tx.value }); return false; } catch { return true; }
}

for (const c of [A, B]) await l.request({ method: 'anvil_setBalance', params: [c.address, '0x' + parseEther('100').toString(16)] });
caso('rede é a cópia da Base (chainId 8453)', (await l.getChainId()) === 8453);
const routerGrao0 = await grao(U.router), routerEth0 = await eth(U.router);

// 1. cotação
const q1 = await cotar(l, 8453, GRAO, true, parseEther('0.00005'));
caso('cota 0,00005 ETH -> GRAO (mais de 1.000 GRAO)', q1 > parseEther('1000'), formatEther(q1));

// 2. compra de 0,001 ETH
const v = parseEther('0.001');
const q = await cotar(l, 8453, GRAO, true, v);
const [g0, e0] = [await grao(A.address), await eth(A.address)];
const { r, gas } = await mandar(A, txTroca({ chainId: 8453, grao: GRAO, compra: true, valor: v, minimo: minimoCom(q, 100), prazo: (await agora()) + 1200 }));
caso('compra confirmada', r.status === 'success');
const ganhou = (await grao(A.address)) - g0;
caso('recebeu exatamente o GRAO cotado', ganhou === q, `${formatEther(ganhou)} vs ${formatEther(q)}`);
caso('pagou 0,001 ETH + taxa', e0 - (await eth(A.address)) === v + gas);
caso('o router não ficou com ETH nem GRAO', (await eth(U.router)) === routerEth0 && (await grao(U.router)) === routerGrao0);

// 3. proteção de preço: mínimo acima do que sai -> recusa, nada muda
const q3 = await cotar(l, 8453, GRAO, true, v);
caso('mínimo acima do cotado: a rede recusa', await falha(A, txTroca({ chainId: 8453, grao: GRAO, compra: true, valor: v, minimo: q3 + 1n, prazo: (await agora()) + 1200 })));
caso('prazo vencido: a rede recusa', await falha(A, txTroca({ chainId: 8453, grao: GRAO, compra: true, valor: v, minimo: 0n, prazo: (await agora()) - 1 })));

// 4. compra grande demais para a pool: a cotação avisa; e mesmo mandando direto ao router, sem
//    cotar, o ETH que a pool não usa volta (SWEEP) ou a rede recusa: ninguém perde o ETH a mais
const grande = parseEther('5');
let semLiq = false;
try { await cotar(l, 8453, GRAO, true, grande); } catch (e) { semLiq = e.semLiquidez === true; }
caso('cotação de 5 ETH avisa que a pool não tem liquidez', semLiq);
const [g4, e4] = [await grao(B.address), await eth(B.address)];
const t4 = txTroca({ chainId: 8453, grao: GRAO, compra: true, valor: grande, minimo: 0n, prazo: (await agora()) + 1200 });
if (await falha(B, t4)) caso('compra grande sem cotar: a rede recusa (nada sai)', true);
else {
  const m4 = await mandar(B, t4);
  const gastou = e4 - (await eth(B.address)) - m4.gas;
  console.log('     compra de 5 ETH sem cotar: recebeu', formatEther((await grao(B.address)) - g4), 'GRAO, gastou', formatEther(gastou), 'ETH');
  caso('compra grande sem cotar: só gastou o que a pool usou e o router ficou vazio', gastou < grande && (await eth(U.router)) === routerEth0);
}

// 5. venda: autorizações e troca
const meu = await grao(A.address);
const vender = meu / 2n;
let passos = await passosVenda(l, 8453, GRAO, A.address, vender, await agora());
// o GRAO (Solady ERC20) já dá ao Permit2 autorização ilimitada: na 1ª venda só falta a do Permit2 ao router
caso('venda pede 1 autorização na primeira vez (Permit2 -> router)', passos.length === 1 && passos[0].tipo === 'permit2', passos.map((p) => p.tipo).join(','));
caso('sem autorização a venda é recusada', await falha(A, txTroca({ chainId: 8453, grao: GRAO, compra: false, valor: vender, minimo: 0n, prazo: (await agora()) + 1200 })));
for (const p of passos) caso('autorização ' + p.tipo, (await mandar(A, p.tx)).r.status === 'success');
passos = await passosVenda(l, 8453, GRAO, A.address, vender, await agora());
caso('depois das autorizações não pede mais nada', passos.length === 0);
const qv = await cotar(l, 8453, GRAO, false, vender);
caso('venda: mínimo acima do cotado é recusado', await falha(A, txTroca({ chainId: 8453, grao: GRAO, compra: false, valor: vender, minimo: qv + 1n, prazo: (await agora()) + 1200 })));
const e5 = await eth(A.address);
const m5 = await mandar(A, txTroca({ chainId: 8453, grao: GRAO, compra: false, valor: vender, minimo: minimoCom(qv, 100), prazo: (await agora()) + 1200 }));
caso('venda confirmada', m5.r.status === 'success');
caso('saíram exatamente os GRAO vendidos', meu - (await grao(A.address)) === vender);
caso('recebeu exatamente o ETH cotado', (await eth(A.address)) - e5 + m5.gas === qv, formatEther(qv));
caso('o router continua vazio', (await eth(U.router)) === routerEth0 && (await grao(U.router)) === routerGrao0);

// 6. outra conta não consegue gastar o GRAO de A pela autorização dela
const roubo = txTroca({ chainId: 8453, grao: GRAO, compra: false, valor: parseEther('1'), minimo: 0n, prazo: (await agora()) + 1200 });
const sb = await grao(B.address);
// B tem GRAO mas não autorizou: recusa (a autorização de A não vale para B)
caso('a autorização de uma carteira não serve para outra', sb > 0n && await falha(B, roubo));

console.log(`\n${ok} casos ok`);
