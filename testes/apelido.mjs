// Apelido no ranking, na blockchain local (anvil): nada de GRAO ou ETH reais.
// Roda no fim do testes/rodar-mensagem.sh (A e B já têm GRAO de teste).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createPublicClient, createWalletClient, http, parseAbi } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
import { limparNome, chaveDoNome, dadosDoNome, nomeDaTransacao, refDoNome } from '../comum/apelido.js';

const { RPC_URL: RPC, CONTRATO, API, NTFY_ARQ } = process.env;
const chain = { id: 31337, name: 'anvil', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const leitor = createPublicClient({ chain, transport: http(RPC) });
const A = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a');
const B = privateKeyToAccount('0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6');
const a = A.address.toLowerCase(), b = B.address.toLowerCase();
const cart = (x) => createWalletClient({ chain, transport: http(RPC), account: x });
const abi = parseAbi(['function transfer(address,uint256) returns (bool)', 'function balanceOf(address) view returns (uint256)']);
const G = (n) => BigInt(n) * 10n ** 18n;
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
const api = (p) => fetch(API + p).then((r) => r.json());
let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); console.log('ok  ', nome); ok++; };

// ---------- regras (sem blockchain) ----------
for (const [n, e] of [['Maria 🌾', null], ['MinerUK 🇬🇧', null], ['Ж Иван', null], ['José_da-Silva.2', null], ['ab', 'curto'], ['🌾🌾🌾', 'curto'],
  ['um nome muito grande demais aqui', 'longo'], ['<script>', 'caractere'], ['olá#1', 'caractere'], ['0xabc123', 'parece-endereco'],
  ['Criador oficial', 'reservado'], ['GRÃO miner', null], ['Critograo', null], ['Grão oficial', 'reservado'], ['Ádmin', 'reservado']])
  caso(`nome ${JSON.stringify(n)} → ${e || 'ok'}`, e ? limparNome(n).erro === e : limparNome(n).texto === n, limparNome(n));
caso('"Zé Grão" e "ze_grao" são o mesmo nome', chaveDoNome('Zé Grão') === chaveDoNome('ze_grao'));
{
  const dentro = dadosDoNome('Fazenda 🌾', G(5000)).slice(2);
  caso('nome embrulhado (carteira de conta inteligente) é achado', nomeDaTransacao('0x' + 'ab'.repeat(70) + dentro + '00'.repeat(12), refDoNome('Fazenda 🌾')).texto === 'Fazenda 🌾');
}

// ---------- na blockchain local ----------
const r0 = await api('/api/apelidos');
caso('preço anunciado é 5.000 GRAO', r0.preco === G(5000).toString(), r0.preco);
const PRECO = BigInt(r0.preco);
const mandar = async (quem, data) => { const hash = await cart(quem).sendTransaction({ to: CONTRATO, data }); await leitor.waitForTransactionReceipt({ hash }); return hash.toLowerCase(); };
async function resultado(conta, hash) {
  for (let i = 0; i < 40; i++) {
    const r = await api('/api/apelidos?conta=' + conta);
    const x = r.doPagador.find((y) => y.tx === hash);
    if (x) return { r, x };
    await dormir(1500);
  }
  throw new Error('o servidor não registrou ' + hash);
}

const N1 = 'Minerador Teste 🌾';
let h = await mandar(A, dadosDoNome(N1, PRECO));
let { r, x } = await resultado(a, h);
caso('A pagou e ficou com o nome', !x.erro && r.atual.nome === N1, r.atual);
caso('o nome aparece na lista pública', (await api('/api/apelidos')).lista.some((y) => y.conta === a && y.nome === N1));
caso('consulta: o nome está ocupado para B', (await api(`/api/apelidos?nome=${encodeURIComponent('minerador_teste🌾')}&conta=${b}`)).consulta.erro === 'em-uso');
caso('consulta: para A ele é "seu"', (await api(`/api/apelidos?nome=${encodeURIComponent(N1)}&conta=${a}`)).consulta.seu === true);

await leitor.waitForTransactionReceipt({ hash: await cart(A).writeContract({ address: CONTRATO, abi, functionName: 'transfer', args: [B.address, G(5000)] }) });
h = await mandar(B, dadosDoNome('MINERADOR TESTE🌾', PRECO));
({ r, x } = await resultado(b, h));
caso('B tenta o mesmo nome escrito diferente: recusado (em-uso)', x.erro === 'em-uso' && !r.atual, x);

h = await mandar(A, dadosDoNome('Admin Zé', PRECO));
({ r, x } = await resultado(a, h));
caso('nome com palavra reservada é recusado e o antigo continua', x.erro === 'reservado' && r.atual.nome === N1, x);

h = await mandar(A, dadosDoNome('Barato', G(1000)));
({ r, x } = await resultado(a, h));
caso('pagamento abaixo do preço é recusado', x.erro === 'abaixo-do-preco' && r.atual.nome === N1, x);

const daMensagem = (await api('/api/mensagens?pagador=' + a)).doPagador.map((y) => y.tx);
caso('nenhum pagamento de apelido virou mensagem (nem recusada)', !daMensagem.includes(h) && (await api('/api/mensagens')).recusadas.every((y) => y.tx !== h));

// trocar para um nome com número longo: fica esperando aprovação
const N2 = 'zap 71999991234';
h = await mandar(A, dadosDoNome(N2, PRECO));
({ r, x } = await resultado(a, h));
caso('nome com número longo fica esperando aprovação', !x.erro && x.emRevisao && r.atual.emRevisao && r.atual.nome === null && r.atual.nomePendente === N2, r.atual);
caso('enquanto espera, A não aparece com nome na lista', !(await api('/api/apelidos')).lista.some((y) => y.conta === a));
caso('o nome antigo de A ficou livre para B', (await api(`/api/apelidos?nome=${encodeURIComponent(N1)}&conta=${b}`)).consulta.livre === true);

const avisos = () => fs.readFileSync(NTFY_ARQ, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
let aviso;
for (let i = 0; i < 10 && !aviso; i++) { aviso = avisos().find((y) => y.corpo.includes(N2)); if (!aviso) await dormir(500); }
caso('chegou aviso no celular com Aprovar e Esconder', aviso && /Aprovar/.test(aviso.headers.actions) && /Esconder/.test(aviso.headers.actions) && aviso.headers.priority === 'high', aviso?.headers);
const avisoN1 = avisos().find((y) => y.corpo.includes(N1));
caso('o aviso do primeiro nome (sem revisão) tem só Esconder', avisoN1 && !/Aprovar/.test(avisoN1.headers.actions));
const botoes = Object.fromEntries(aviso.headers.actions.split(';').map((y) => y.split(',').map((z) => z.trim())).map(([, n, u]) => [n, u]));
caso('link de apelido sem tipo=nome não funciona (403)', (await fetch(botoes.Aprovar.replace('tipo=nome&', ''), { method: 'POST' })).status === 403);
caso('token errado é recusado (403)', (await fetch(botoes.Aprovar.replace(/t=[0-9a-f]/, 't=z'), { method: 'POST' })).status === 403);
caso('Aprovar funciona', (await fetch(botoes.Aprovar, { method: 'POST' })).status === 200);
caso('aprovado: A aparece com o nome novo', (await api('/api/apelidos')).lista.some((y) => y.conta === a && y.nome === N2));
caso('Esconder funciona', (await fetch(botoes.Esconder, { method: 'POST' })).status === 200);
r = await api('/api/apelidos?conta=' + a);
caso('escondido: some da lista e o dono vê "escondido"', !(await api('/api/apelidos')).lista.some((y) => y.conta === a) && r.atual.oculto && r.atual.nome === null);

// volta ao primeiro nome (para o teste da tela)
h = await mandar(A, dadosDoNome(N1, PRECO));
({ r, x } = await resultado(a, h));
caso('A pagou de novo e voltou ao primeiro nome', !x.erro && r.atual.nome === N1, x);

console.log(`\n${ok} casos ok no apelido`);
console.log('saldo A', (await leitor.readContract({ address: CONTRATO, abi, functionName: 'balanceOf', args: [A.address] })) / 10n ** 18n);
