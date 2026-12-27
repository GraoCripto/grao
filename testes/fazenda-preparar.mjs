// Prepara a tela da Fazenda e da Cápsula: carteiras que mineraram, uma fazenda antiga e GRAO de teste (anvil).
import { createPublicClient, createWalletClient, http, parseAbi } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
const { db } = await import('../servidor/src/db.js');
await import('../servidor/src/apelidos.js');
await import('../servidor/src/fazenda.js');
import * as R from '../comum/fazenda.js';
const RPC = process.env.RPC_URL, CONTRATO = process.env.CONTRATO;
const chain = { id: 31337, name: 'anvil', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const [PUB, A, B] = ['ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', '5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a', '7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6'].map((k) => privateKeyToAccount('0x' + k));
const V = privateKeyToAccount('0x' + '11'.repeat(32)), N = privateKeyToAccount('0x' + '22'.repeat(32));
const G1 = privateKeyToAccount('0x' + '77'.repeat(32)), G2 = privateKeyToAccount('0x' + '78'.repeat(32)); // carteiras do site: GRAO sim, ETH não
const min = (a) => a.address.toLowerCase();
for (const [a, blocos] of [[A, 40], [B, 5], [G1, 12], [G2, 12], [V, 1500], [N, 90]]) db.prepare('INSERT INTO contas (conta, total, blocos, primeiro_bloco, ultimo_bloco) VALUES (?, ?, ?, 1, 2900)').run(min(a), '1000000000000000000000', blocos);
for (const [a, nome] of [[V, 'Semeador'], [N, 'Sítio Boa Vista']]) db.prepare("INSERT INTO apelidos (tx, log, conta, nome, chave, valor, criado_em) VALUES (?, 0, ?, ?, ?, '1', 1)").run('0x' + nome.length, min(a), nome, nome.toLowerCase().replace(/\s/g, ''));
// dias minerados por V: um bloco em cada um de 2 dias (o banco de teste começa há 2 dias)
const { idDe } = await import('../servidor/src/db.js');
for (const [i, minuto] of [1, 1500, 2900].entries()) { const n = i + 1; db.prepare('INSERT INTO blocos (numero, minuto, recompensa, peso_total, mineradores, fechado_em) VALUES (?, ?, 1, 1, 1, ?)').run(n, minuto, Number(process.env.INICIO) + minuto * 60); db.prepare('INSERT INTO trab (bloco, cid, peso) VALUES (?, ?, 1)').run(n, idDe(min(V))); }
const t = Math.floor(Date.now() / 1000);
const nomes = { '1.0.0.0': 'Brasa', '10.2.1.0': 'Flor de Maio', '6.1.2.1': 'Lagoa', '9.3.4.3': 'Noite de São João', '4.0.1.2': 'Limãozinho', '7.2.3.1': null, '8.1.0.0': 'Uva do Mato', '3.0.0.1': 'Vaga-lume', '11.3.2.2': 'Coração da Serra', '5.2.0.0': 'Mar de Minas', '2.3.1.0': 'Estrela-guia' };
for (const [id, nome] of Object.entries(nomes)) db.prepare('INSERT INTO fazenda_cafes (id, conta, pais, nome, chave, criado_em) VALUES (?, ?, ?, ?, ?, ?)').run(id, min(id === '8.1.0.0' ? N : V), '0.0.0.0 2.0.0.0', nome, nome && 'x' + id, t);
const lote = (x, y, c, parte = 0, agua = 0) => (c ? { x, y, c, falta: Math.round(R.duracao(c) * (1 - parte)), ult: t, agua: agua ? t + agua : 0 } : { x, y });
const base = { sacas: 10, adubo: 3, blocos: 1500, sementes: {}, avisos: [], premios: [], torra: null, T: 12, zonas: [], casa: { x: 1, y: 1, nivel: 1, parede: 0, telhado: 0, porta: 0 }, lotes: [], coisas: [] };
const estado = (x) => JSON.stringify({ ...base, ...x });
const est = R.estacaoEm(t, Number(process.env.FAZENDA_INICIO || process.env.INICIO));
const c = (id, ...lugares) => lugares.map(([x, y]) => ({ id, x, y, ...(R.COISAS[id].rende ? { t: t - 90000 } : {}) }));
const CAFES = ['0.0.0.0', '9.3.4.3', '11.3.2.2', '6.1.2.1', '10.2.1.0', '2.0.0.0', '7.2.3.1', '5.2.0.0', '4.0.1.2'], lotes = [];
for (let y = 6; y < 11; y++) for (let x = 7; x < 13; x++) { const i = lotes.length; lotes.push(lote(x, y, i % 11 === 10 ? null : CAFES[(i * 4 + y) % 9], [1, 0.8, 1, 0.55, 1, 0.3, 1][i % 7], i % 7 === 3 ? 9000 : 0)); }
for (let x = -6; x < -2; x++) for (const y of [4, 5]) lotes.push(lote(x, y, CAFES[(x + y + 9) % 9], x % 2 ? 1 : 0.6));
db.prepare('INSERT INTO fazendas (conta, criada_em, ativa_em, colheitas, descobertas, estado) VALUES (?, ?, ?, 148, 10, ?)').run(min(V), t, t, estado({
  sacas: 1200, adubo: 7, sementes: { '9.3.4.3': 2, '11.3.2.2': 3, '6.1.2.1': 1, '10.2.1.0': 4, '7.2.3.1': 1, '2.0.0.0': 2 }, T: 16, zonas: ['pomar', 'rio'], casa: { x: 1, y: 1, nivel: 4, parede: 0, telhado: 0, porta: 0 }, lotes,
  avisos: [{ tipo: 'ajuda', de: min(N), n: 3, em: t }, { tipo: 'presente', de: min(N), cafe: '8.1.0.0', em: t }, { tipo: 'mineracao', n: 2, em: t }],
  coisas: [...c('arvoremina', [8, 1]), ...c('ipe', [11, 1], [14, 4]), ...c('poco', [11, 4]), ...c('lago', [1, 11]), ...c('trator', [13, 12]), ...c(est.enfeite, [6, 13]), ...c('terreiro', [12, 1]), ...c('espantalho', [13, 8]), ...c('galinha', [6, 2], [7, 3]), ...c('vaca', [-3, -4], [-5, -3]), ...c('laranjeira', [-6, -6], [-3, -7], [-7, -2]), ...c('mangueira', [-2, -2]),
    ...c('caminho', [3, 5], [3, 6], [3, 7], [4, 7], [5, 7], [6, 7], [3, 8], [3, 9]), ...c('cerca', [7, 12], [8, 12], [9, 12], [10, 12]), ...c('flores', [0, 5], [1, 5], [5, 1], [5, 2], [6, 5]), ...c('banco', [5, 9]), ...c('arvore', [0, 15], [15, 15], [15, 0], [0, 7])] }));
db.prepare('INSERT INTO fazendas (conta, criada_em, ativa_em, colheitas, descobertas, estado) VALUES (?, ?, ?, 31, 1, ?)').run(min(N), t, t, estado({ blocos: 90, casa: { x: 1, y: 1, nivel: 2, parede: 3, telhado: 3, porta: 3 },
  lotes: [lote(6, 5, '8.1.0.0', 0.5), lote(7, 5, '0.0.0.0', 0.3), lote(8, 5, '0.0.0.0', 1), lote(6, 6), lote(7, 6), lote(8, 6, '2.0.0.0', 0.7)], coisas: [...c('galinha', [6, 2]), ...c('arvoremina', [8, 1]), ...c('flores', [0, 5], [5, 1])] }));
const s = R.semanaDe(t);
for (const [i, k] of [[1, 0], [2, 0]]) db.prepare('INSERT INTO fazenda_metas (semana, meta, batida) VALUES (?, 60, 1)').run(s - i - k);
db.prepare('INSERT INTO fazenda_semana (semana, conta, sacas) VALUES (?, ?, 36)').run(s, min(V));
{ // carteira do site que minerou 25 blocos hoje: duas cartas ganhas minerando
  const M = privateKeyToAccount('0x' + '79'.repeat(32)), i0 = Number(process.env.INICIO), meiaNoite = Math.ceil((Math.floor((t - 10800) / 86400) * 86400 + 10800 - i0) / 60), agoraMin = Math.max(meiaNoite, Math.floor((t - i0) / 60) - 27); // sempre no dia de hoje, mesmo logo depois da meia-noite
  db.prepare('INSERT INTO contas (conta, total, blocos, primeiro_bloco, ultimo_bloco) VALUES (?, ?, 25, 4, 28)').run(min(M), '1000000000000000000000');
  for (let n = 4; n < 29; n++) { db.prepare('INSERT INTO blocos (numero, minuto, recompensa, peso_total, mineradores, fechado_em) VALUES (?, ?, 1, 1, 1, ?)').run(n, agoraMin + n - 4, i0 + (agoraMin + n - 4) * 60); db.prepare('INSERT INTO trab (bloco, cid, peso) VALUES (?, ?, 1)').run(n, idDe(min(M))); }
}
if (RPC) { // GRAO de teste para A e B
  const abi = parseAbi(['function publicar(uint64,uint256,bytes32,bytes32,bytes)', 'function sacar(address,uint256,bytes32[])']);
  const leitor = createPublicClient({ chain, transport: http(RPC), pollingInterval: 300 }), cart = (a) => createWalletClient({ chain, transport: http(RPC), account: a });
  const G = (n) => BigInt(n) * 10n ** 18n, contas = [[A.address, String(G(30_000))], [B.address, String(G(20_000))], [G1.address, String(G(30_000))], [G2.address, String(G(50_000))]], arv = StandardMerkleTree.of(contas, ['address', 'uint256']);
  const mandar = async (a, functionName, args) => leitor.waitForTransactionReceipt({ hash: await cart(a).writeContract({ address: CONTRATO, abi, functionName, args }) });
  await mandar(PUB, 'publicar', [30n, G(130_000), arv.root, '0x' + '11'.repeat(32), '0x']);
  await new Promise((r) => setTimeout(r, 12_000));
  await Promise.all([A, B].map((a, i) => mandar(a, 'sacar', [a.address, BigInt(contas[i][1]), arv.getProof(i)])));
  for (const [i, a] of [[2, G1], [3, G2]]) await mandar(A, 'sacar', [a.address, BigInt(contas[i][1]), arv.getProof(i)]);
  const { registrarRef } = await import('../servidor/src/queimas.js'); registrarRef(R.refDaFazenda(G2.address), 'fazenda');
}
console.log('fazendas e GRAO de teste prontos');
