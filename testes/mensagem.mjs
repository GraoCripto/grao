// Mensagem no bloco, de ponta a ponta numa blockchain local (anvil): nada de GRAO ou ETH reais.
// Roda pelo testes/rodar-mensagem.sh (que sobe o anvil, o contrato e o servidor).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createPublicClient, createWalletClient, http, parseAbi, keccak256, toHex, toBytes, encodeFunctionData } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { criarHasher, hexParaBytes } from '../comum/hasher.js';
import { limparTexto, dadosDaMensagem, refDaMensagem, textoDaTransacao, ABI_PAGAR, comAgenda, separarAgenda, precisaRevisao } from '../comum/mensagem.js';

const RPC = process.env.RPC_URL, CONTRATO = process.env.CONTRATO, API = process.env.API;
const chain = { id: 31337, name: 'anvil', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const leitor = createPublicClient({ chain, transport: http(RPC) });
const PUB = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80');
const A = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a');
const B = privateKeyToAccount('0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6');
const cart = (a) => createWalletClient({ chain, transport: http(RPC), account: a });
const abi = parseAbi([
  'function publicar(uint64,uint256,bytes32,bytes32,bytes)',
  'function sacar(address,uint256,bytes32[])',
  'function balanceOf(address) view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function pagar(address,uint256,uint16,uint16,bytes32)',
]);
const G = (n) => BigInt(n) * 10n ** 18n;
const ler = (f, args = []) => leitor.readContract({ address: CONTRATO, abi, functionName: f, args });
const esperar = (h) => leitor.waitForTransactionReceipt({ hash: h });
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
const api = (p) => fetch(API + p).then((r) => r.json());
let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra ? ' — ' + JSON.stringify(extra) : '')); console.log('ok  ', nome); ok++; };

// ---------- 1. regras do texto (sem blockchain) ----------
caso('texto normal passa', limparTexto('  De grão   em grão ').texto === 'De grão em grão');
caso('texto vazio é recusado', limparTexto('   ').erro === 'vazio');
caso('121 caracteres é recusado', limparTexto('a'.repeat(121)).erro === 'longo');
caso('120 caracteres passa', limparTexto('a'.repeat(120)).texto?.length === 120);
caso('quebra de linha vira espaço', limparTexto('a\nb').texto === 'a b');
caso('caractere de controle é recusado', limparTexto('a\u0007b').erro === 'caractere');
caso('inversão de direção (RTL) é recusada', limparTexto('abc‮def').erro === 'caractere');
caso('emoji composto (com U+200D) passa', !!limparTexto('👨‍👩‍👧 família').texto);

// carteira de conta inteligente: a chamada vem embrulhada (caso real de 07/12/2026)
const real = JSON.parse(fs.readFileSync(new URL('./casos/tx-conta-inteligente.json', import.meta.url)));
caso('transação real embrulhada (MetaMask conta inteligente): acha o texto',
  textoDaTransacao(real.input, real.ref).texto === 'Grain by grain, the hen fills her crop. Block 1,000 of GRAO, mined by people all over the world.');
caso('embrulhada com ref de outro texto: recusa', !!textoDaTransacao(real.input, refDaMensagem('outro texto')).erro);
{
  const T = 'Embrulho sem zeros, ção 🌾';
  const dentro = dadosDaMensagem(T, G(10_000)).slice(2);
  const embrulho = (antes, depois) => '0x' + antes + dentro + depois;
  { // muitas chamadas repetidas nos dados não podem ocupar o servidor
    const ref = '0x' + '41'.repeat(32), cham = dadosDaMensagem('x', 1n).slice(2, 2 + 132 * 2) + ref.slice(2) + '42'.repeat(500), t0 = performance.now();
    const lido = textoDaTransacao('0x' + '42'.repeat(10) + cham.repeat(180), ref);
    caso('dados cheios de chamadas repetidas: recusa rápido', !!lido.erro && performance.now() - t0 < 800, performance.now() - t0);
  }
  caso('embrulho com dados não-zero depois do texto: acha só o texto', textoDaTransacao(embrulho('ab'.repeat(77), 'ff'.repeat(5) + '41'.repeat(40)), refDaMensagem(T)).texto === T);
  caso('embrulho com zeros depois do texto: acha o texto', textoDaTransacao(embrulho('12'.repeat(100), '00'.repeat(20)), refDaMensagem(T)).texto === T);
  caso('embrulho sem o texto: sem-texto', textoDaTransacao('0x' + 'ab'.repeat(10) + dentro.slice(0, 164 * 2) + '00'.repeat(30), refDaMensagem(T)).erro === 'sem-texto');
}

// ---------- 1b. bloco escolhido ("@<bloco>:" no começo do texto gravado) ----------
{
  const T = 'a'.repeat(120);
  const d = dadosDaMensagem(comAgenda(T, 7000), G(10_000));
  const lido = textoDaTransacao(d, refDaMensagem(comAgenda(T, 7000)));
  caso('agendada: o texto volta com o bloco na frente', lido.texto === '@7000:' + T, lido);
  caso('agendada: separa bloco e texto', separarAgenda(lido.texto).bloco === 7000 && separarAgenda(lido.texto).texto === T);
  caso('agendada: o "@7000:" não conta nos 120 caracteres', !lido.erro);
  const trocado = d.replace(toHex(toBytes('@7000:')).slice(2), toHex(toBytes('@7001:')).slice(2));
  caso('trocar o bloco nos dados depois de pago: recusa (ref)', textoDaTransacao(trocado, refDaMensagem(comAgenda(T, 7000))).erro === 'ref');
  caso('sem bloco escolhido: igual a antes', textoDaTransacao(dadosDaMensagem('oi', G(1)), refDaMensagem('oi')).texto === 'oi' && separarAgenda('oi').bloco === null);
  caso('texto agendado longo demais (121) é recusado', !!textoDaTransacao(dadosDaMensagem(comAgenda('a'.repeat(121), 5), G(1)), refDaMensagem(comAgenda('a'.repeat(121), 5))).erro);
  caso('"@0:" e "@01:" não são bloco escolhido', separarAgenda('@0:x').bloco === null && separarAgenda('@01:x').bloco === null);
  caso('número do bloco não faz a mensagem ir para revisão', precisaRevisao(separarAgenda('@123456789:oi').texto) === null);
}

// ---------- 2. GRAO de teste para A e B: registro com espera de 10 s e saque ----------
const contas = [[A.address, G(130_000).toString()], [B.address, G(5_000).toString()]];
const arvore = StandardMerkleTree.of(contas, ['address', 'uint256']);
let h = await cart(PUB).writeContract({ address: CONTRATO, abi, functionName: 'publicar', args: [30n, G(135_000), arvore.root, '0x' + '11'.repeat(32), '0x'] });
await esperar(h);
await dormir(13_000);
for (const [i, [conta, total]] of contas.entries()) {
  const quem = i === 0 ? A : B;
  await esperar(await cart(quem).writeContract({ address: CONTRATO, abi, functionName: 'sacar', args: [conta, BigInt(total), arvore.getProof(i)] }));
}
caso('A e B sacaram GRAO de teste', (await ler('balanceOf', [A.address])) === G(130_000) && (await ler('balanceOf', [B.address])) === G(5_000));

// ---------- 3. pagamentos de mensagem ----------
const resumo0 = await api('/api/mensagens');
caso('preço anunciado é 10.000 GRAO', resumo0.preco === G(10_000).toString(), resumo0.preco);
const PRECO = BigInt(resumo0.preco);
const mandar = async (quem, data) => {
  const hash = await cart(quem).sendTransaction({ to: CONTRATO, data });
  const r = await esperar(hash);
  return { hash, r };
};
const supply0 = await ler('totalSupply');
const T1 = 'Olá, mundo! 🌾 De grão em grão, a galinha enche o papo.';
const m1 = await mandar(A, dadosDaMensagem(T1, PRECO));
caso('pagamento com texto colado nos dados é aceito pelo contrato', m1.r.status === 'success');
caso('os 10.000 GRAO foram queimados (A e o total caíram)', (await ler('balanceOf', [A.address])) === G(120_000) && supply0 - (await ler('totalSupply')) === PRECO);
const tx1 = await leitor.getTransaction({ hash: m1.hash });
caso('o texto está dentro da transação, na blockchain', textoDaTransacao(tx1.input, refDaMensagem(T1)).texto === T1);

// B tem só 5.000: o contrato recusa
let recusou = false;
try { await mandar(B, dadosDaMensagem('sem saldo', PRECO)); } catch { recusou = true; }
caso('quem não tem GRAO suficiente não consegue pagar', recusou);

// pagamentos errados: queimam, mas não viram mensagem
const semTexto = encodeFunctionData({ abi: ABI_PAGAR, functionName: 'pagar', args: ['0x0000000000000000000000000000000000000000', PRECO, 10_000, 0, refDaMensagem('sem texto')] });
const e1 = await mandar(A, semTexto);
const e2 = await mandar(B, dadosDaMensagem('barato demais', G(3_000)));
const errado = dadosDaMensagem('texto A', PRECO).slice(0, -toHex(toBytes('texto A')).length + 2) + toHex(toBytes('texto B')).slice(2);
const e3 = await mandar(A, errado);
// pagamento comum de loja (com recebedor): não é mensagem e nem aparece como recusado
const loja = await esperar(await cart(A).writeContract({ address: CONTRATO, abi, functionName: 'pagar', args: ['0x15d34aaf54267db7d7c367839aaf71a00a2c6a65', G(100), 5000, 5000, keccak256(toHex('pedido-1'))] }));
const T2 = 'Segunda mensagem';
const m2 = await mandar(A, dadosDaMensagem(T2, PRECO));

// ---------- 4. o servidor liga as mensagens aos blocos ----------
let r;
for (let i = 0; i < 40; i++) {
  r = await api('/api/mensagens?pagador=' + A.address);
  if (r.mensagens.length >= 2 && r.recusadas.length >= 3) break;
  await dormir(2000);
}
const porTx = (lista, hash) => lista.find((x) => x.tx === hash.toLowerCase());
caso('as duas mensagens válidas entraram', r.mensagens.length === 2, r.mensagens);
const a1 = porTx(r.mensagens, m1.hash), a2 = porTx(r.mensagens, m2.hash);
caso('a primeira vai para o próximo bloco e a segunda para o seguinte', a1.bloco === r.ultimoBloco + 1 && a2.bloco === a1.bloco + 1, { a1, a2, ultimo: r.ultimoBloco });
caso('texto, pagador e queima conferem', a1.texto === T1 && a1.pagador === A.address.toLowerCase() && a1.queimado === PRECO.toString());
caso('antes do bloco sair, a mensagem aparece "na fila"', a1.esperando === true);
caso('pagamento sem texto é recusado (sem-texto)', porTx(r.recusadas, e1.hash)?.erro === 'sem-texto', r.recusadas);
caso('pagamento abaixo do preço é recusado', porTx(r.recusadas, e2.hash)?.erro === 'abaixo-do-preco');
caso('texto que não bate com o código do pedido é recusado', porTx(r.recusadas, e3.hash)?.erro === 'ref');
caso('pagamento comum de loja não vira mensagem nem recusa', !porTx(r.recusadas, loja.transactionHash) && !porTx(r.mensagens, loja.transactionHash));
caso('o pagador vê o resultado das próprias transações', r.doPagador.some((x) => x.tx === e1.hash.toLowerCase() && x.erro === 'sem-texto'));
caso('próximo bloco livre já conta a fila', r.proximoBloco === a2.bloco + 1 && r.naFila === 2);

// ---------- 4b. bloco escolhido ----------
const u = r.ultimoBloco;
const AG = 'Reservada para um bloco certo';
const g1 = await mandar(A, dadosDaMensagem(comAgenda(AG, u + 8), PRECO));
const g2 = await mandar(A, dadosDaMensagem(comAgenda('Pedi o mesmo bloco, cheguei depois', u + 8), PRECO));
const g3 = await mandar(A, dadosDaMensagem(comAgenda('Longe demais', u + 600_000), PRECO));
for (let i = 0; i < 40; i++) {
  r = await api('/api/mensagens?pagador=' + A.address);
  if (r.mensagens.length >= 5) break;
  await dormir(2000);
}
const b1 = porTx(r.mensagens, g1.hash), b2 = porTx(r.mensagens, g2.hash), b3 = porTx(r.mensagens, g3.hash);
caso('agendada: fica no bloco escolhido, sem o "@" no texto', b1?.bloco === u + 8 && b1.texto === AG && b1.pedido === u + 8, b1);
caso('mesmo bloco pedido depois: vai para o próximo livre depois dele', b2?.bloco === u + 9 && b2.pedido === u + 8, b2);
caso('bloco longe demais (mais de um ano): vai para o próximo livre', b3?.bloco === a2.bloco + 1, { b3, a2 });
caso('as reservadas aparecem "na fila" até o bloco sair', b1.esperando && b2.esperando);
caso('o próximo livre pula as reservadas e a fila não conta as de longe', r.proximoBloco === a2.bloco + 2 && r.naFila === 3, { prox: r.proximoBloco, naFila: r.naFila });
caso('a lista de blocos ocupados à frente vai para a página', [u + 8, u + 9].every((b) => r.ocupados.includes(b)) && r.agendaMaxBlocos === 525600, r.ocupados);

// ---------- 5. minerar um bloco e ver a mensagem nele ----------
const MINERADOR = '0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc';
const est = await api('/api/estado?conta=' + MINERADOR);
const { achados } = criarHasher(hexParaBytes(est.desafio), hexParaBytes(MINERADOR)).buscar(0, 3, 4_000_000, est.t);
const env = await fetch(API + '/api/shares', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ conta: MINERADOR, minuto: est.minuto, t: est.t, nonces: achados.slice(0, 10).map(String) }) }).then((x) => x.json());
caso('shares do minerador aceitas', env.aceitos >= 1, env);
let bloco;
for (let i = 0; i < 45; i++) {
  await dormir(2000);
  bloco = await api('/api/bloco/' + a1.bloco);
  if (bloco.info) break;
}
caso('o bloco saiu com a mensagem dentro', bloco.info?.mensagem?.texto === T1 && bloco.info.mensagem.esperando === false, bloco.info?.mensagem);
const lista = await api('/api/blocos?limite=5');
caso('a lista de blocos (Ao vivo) traz a mensagem', lista.find((b) => b.numero === a1.bloco)?.mensagem?.texto === T1);
const exp = await api('/api/explorador?limite=5');
caso('o explorador traz a mensagem', exp.blocos.find((b) => b.numero === a1.bloco)?.mensagem?.texto === T1);
caso('o hash do bloco não mudou de formato (conferência continua igual)', /^0x[0-9a-f]{64}$/.test(bloco.info.hash));

console.log(`\n${ok} casos ok`);
// para o teste da tela
console.log('MSG_BLOCO=' + a1.bloco);
