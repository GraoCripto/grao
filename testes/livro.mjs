// Livro de ponta a ponta numa blockchain local (anvil): nada de GRAO ou ETH reais.
// Roda pelo testes/rodar-mensagem.sh depois dos testes de mensagem e apelido (que já criaram saques,
// queimas de mensagem e de apelido). A "pool" aqui é uma conta de teste (POOL_MANAGER do servidor).
import assert from 'node:assert/strict';
import { createPublicClient, createWalletClient, http, parseAbi } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';

const RPC = process.env.RPC_URL, CONTRATO = process.env.CONTRATO.toLowerCase(), API = process.env.API;
const chain = { id: 31337, name: 'anvil', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const leitor = createPublicClient({ chain, transport: http(RPC) });
const A = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a');
const B = privateKeyToAccount('0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6');
const POOL = privateKeyToAccount('0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba');
const cart = (a) => createWalletClient({ chain, transport: http(RPC), account: a });
const abi = parseAbi(['function transfer(address,uint256) returns (bool)', 'function balanceOf(address) view returns (uint256)', 'function totalSupply() view returns (uint256)']);
const G = (n) => BigInt(n) * 10n ** 18n;
const ler = (f, args = []) => leitor.readContract({ address: CONTRATO, abi, functionName: f, args });
const api = (p) => fetch(API + p).then((r) => r.json());
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra ? ' — ' + JSON.stringify(extra).slice(0, 400) : '')); console.log('ok  ', nome); ok++; };
const low = (a) => a.toLowerCase();

async function mandar(de, para, valor) {
  const h = await cart(de).writeContract({ address: CONTRATO, abi, functionName: 'transfer', args: [para, valor] });
  const r = await leitor.waitForTransactionReceipt({ hash: h });
  return { tx: h.toLowerCase(), bloco: Number(r.blockNumber) };
}
async function esperarLido(bloco) {
  for (let i = 0; i < 60; i++) {
    const r = await api('/api/livro?limite=500');
    if (r.lidoAteBloco >= bloco) return r;
    await dormir(1000);
  }
  throw new Error('o livro não chegou ao bloco ' + bloco);
}

/** Saldo de cada carteira no livro = saldo na rede; total nas carteiras = criado − queimado − caixa. */
async function conferirSaldos(r, quando) {
  for (const d of r.detentores) {
    const naRede = await ler('balanceOf', [d.conta]);
    caso(`${quando}: saldo de ${d.conta.slice(0, 8)} no livro é o da rede`, BigInt(d.saldo) === naRede, { livro: d.saldo, rede: naRede.toString() });
  }
  const caixa = await ler('balanceOf', [CONTRATO]);
  caso(`${quando}: GRAO nas carteiras = totalSupply − caixa do contrato`, BigInt(r.totais.existe) === (await ler('totalSupply')) - caixa);
}

// ---------- 1. o que os testes anteriores já fizeram ----------
let r = await esperarLido(Number(await leitor.getBlockNumber()) - 6);
caso('livro tem os 2 saques de teste (A 130.000, B 5.000)', r.totais.quantidade.saque === 2 && r.totais.criado === G(135_000).toString(), r.totais);
const saques = r.lista.filter((l) => l.tipo === 'saque');
caso('saque sai do contrato para a carteira', saques.every((l) => l.de === CONTRATO) && saques.some((l) => l.para === low(A.address)));
const queimas = r.lista.filter((l) => l.tipo === 'queima');
caso('queimas das mensagens e do apelido estão no livro', queimas.length >= 2 && BigInt(r.totais.queimado) > 0n, r.totais);
caso('queima de mensagem diz o bloco da mensagem', queimas.some((l) => l.motivo && 'mensagem' in l.motivo));
caso('queima de apelido diz o nome', queimas.some((l) => l.motivo?.apelido));
caso('soma das queimas = totalSupply criado − totalSupply atual', BigInt(r.totais.criado) - BigInt(r.totais.queimado) === await ler('totalSupply'));
await conferirSaldos(r, 'antes');

// ---------- 2. transferência, venda e compra novas ----------
const t1 = await mandar(A, B.address, G(1_000));
const v1 = await mandar(A, POOL.address, G(2_000));
const c1 = await mandar(POOL, B.address, G(500));
r = await esperarLido(c1.bloco);
const achar = (tx) => r.lista.filter((l) => l.tx === tx);
caso('transferência de A para B', achar(t1.tx).length === 1 && achar(t1.tx)[0].tipo === 'transferencia' && achar(t1.tx)[0].valor === G(1_000).toString(), achar(t1.tx));
caso('A mandou para a pool: venda', achar(v1.tx)[0]?.tipo === 'venda' && achar(v1.tx)[0].de === low(A.address), achar(v1.tx));
caso('a pool mandou para B: compra', achar(c1.tx)[0]?.tipo === 'compra' && achar(c1.tx)[0].para === low(B.address), achar(c1.tx));
caso('mais nova primeiro', r.lista[0].tx === c1.tx);
caso('totais de compra e venda', r.totais.comprado === G(500).toString() && r.totais.vendido === G(2_000).toString() && r.totais.quantidade.compra === 1 && r.totais.quantidade.venda === 1, r.totais);
const p = r.detentores.find((d) => d.conta === low(POOL.address));
caso('a pool aparece em "quem tem GRAO", marcada como pool', p && p.pool === true && p.saldo === G(1_500).toString(), p);
caso('a pool não conta como carteira', r.totais.carteiras === r.detentores.filter((d) => !d.pool).length);
await conferirSaldos(r, 'depois');

// ---------- 3. filtros e páginas ----------
const soCompras = await api('/api/livro?tipo=compra');
caso('filtro por tipo', soCompras.lista.length === 1 && soCompras.lista[0].tx === c1.tx);
const doB = await api('/api/livro?conta=' + B.address);
caso('filtro por carteira (aceita maiúsculas): só linhas com B', doB.lista.length >= 3 && doB.lista.every((l) => l.de === low(B.address) || l.para === low(B.address)));
caso('tipo desconhecido é ignorado (mostra tudo)', (await api('/api/livro?tipo=xyz&limite=500')).lista.length === r.lista.length);
caso('carteira inválida é ignorada (mostra tudo)', (await api('/api/livro?conta=abc&limite=500')).lista.length === r.lista.length);
const pag1 = await api('/api/livro?limite=2');
const pag2 = await api('/api/livro?limite=2&antes=' + pag1.proxima);
caso('página 1 tem 2 linhas e aponta a próxima', pag1.lista.length === 2 && pag1.proxima > 0);
caso('página 2 continua sem repetir', pag2.lista.length >= 1 && !pag2.lista.some((l) => pag1.lista.some((x) => x.tx === l.tx && x.tipo === l.tipo && x.para === l.para)));
let todas = [], antes = '';
for (let i = 0; i < 50; i++) {
  const x = await api('/api/livro?limite=3' + antes);
  todas = todas.concat(x.lista);
  if (!x.proxima) break;
  antes = '&antes=' + x.proxima;
}
caso('andando página por página chega em todas as linhas, sem faltar nem repetir', todas.length === r.lista.length && new Set(todas.map((l) => l.tx + l.tipo + l.para)).size === todas.length, { paginas: todas.length, tudo: r.lista.length });
caso('antes inválido é ignorado', (await api('/api/livro?antes=-5&limite=500')).lista.length === r.lista.length);
console.log(`\n${ok} casos do livro passaram`);
