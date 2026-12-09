// Revisão automática, aviso no celular (ntfy de mentira) e botões de moderação.
// Roda no fim do testes/rodar-mensagem.sh, na blockchain local: nada de GRAO ou ETH reais.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createPublicClient, createWalletClient, http } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
import { dadosDaMensagem, precisaRevisao } from '../comum/mensagem.js';

const { RPC_URL: RPC, CONTRATO, API, NTFY_ARQ } = process.env;
const chain = { id: 31337, name: 'anvil', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const leitor = createPublicClient({ chain, transport: http(RPC) });
const A = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a');
const carteira = createWalletClient({ chain, transport: http(RPC), account: A });
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
const api = (p) => fetch(API + p).then((r) => r.json());
let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra ? ' — ' + JSON.stringify(extra) : '')); console.log('ok  ', nome); ok++; };

// ---------- regra (sem blockchain) ----------
const revisa = {
  'visite golpe.com': 'link', 'acesse www.x.net': 'link', 't.me/grupo': 'link', 'golpe . com': 'link',
  'meu zap 71 99999-1234': 'numero', 'CPF 123.456.789-00': 'numero', 'dia 07/12/2026 tel 71999991234': 'numero',
  'mande ETH para 0x9593638Af316A341E781C288C1EDd9871d91c00A': 'carteira', 'fulano@gmail.com': 'link',
};
for (const [t, motivo] of Object.entries(revisa)) caso(`espera aprovação (${motivo}): ${t}`, precisaRevisao(t) === motivo, precisaRevisao(t));
for (const t of ['De grão em grão, a galinha enche o papo.', 'Feliz 2026! Bloco 1.000', 'Ano 2026, dia 07/12/2026', 'Placar 3x1, 10.000 GRAO queimados', 'Grain by grain. Block 1,000 of GRAO.'])
  caso(`aparece direto: ${t}`, precisaRevisao(t) === null, precisaRevisao(t));

// ---------- avisos das mensagens normais (já gravadas antes) ----------
const avisos = () => (fs.existsSync(NTFY_ARQ) ? fs.readFileSync(NTFY_ARQ, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const normal = avisos().find((a) => a.corpo.includes('Segunda mensagem') || a.corpo.includes('Olá, mundo!'));
caso('mensagem normal: chegou aviso no celular', !!normal, avisos().length);
caso('aviso normal tem só o botão Esconder', normal.headers.actions.includes('Esconder') && !normal.headers.actions.includes('Aprovar'), normal.headers.actions);

// ---------- mensagem com link: fica esperando aprovação ----------
const T = 'Ganhe GRAO grátis em golpe-teste.com';
const preco = (await api('/api/mensagens')).preco;
const hash = await carteira.sendTransaction({ to: CONTRATO, data: dadosDaMensagem(T, preco) });
await leitor.waitForTransactionReceipt({ hash });
let minha;
for (let i = 0; i < 40 && !minha; i++) {
  await dormir(1500);
  minha = (await api('/api/mensagens?pagador=' + A.address)).doPagador?.find((m) => m.tx === hash.toLowerCase());
}
caso('mensagem com link foi aceita e ligada a um bloco', minha && minha.bloco > 0 && !minha.erro, minha);
caso('mas fica esperando aprovação: o site não mostra o texto', minha.emRevisao === true && minha.oculta === true && minha.texto === null, minha);
const publico = (await api('/api/mensagens')).mensagens.find((m) => m.tx === hash.toLowerCase());
caso('na lista pública também não aparece o texto', publico && publico.texto === null && publico.emRevisao);

let aviso;
for (let i = 0; i < 10 && !aviso; i++) { aviso = avisos().find((a) => a.corpo.includes(T)); if (!aviso) await dormir(500); }
caso('chegou aviso no celular com o texto', !!aviso);
caso('aviso de revisão é de prioridade alta e diz que espera aprovação', aviso.headers.priority === 'high' && /aprova/i.test(aviso.headers.title) && aviso.corpo.includes('ESPERANDO APROVAÇÃO'), aviso.headers);
const botoes = Object.fromEntries(aviso.headers.actions.split(';').map((b) => b.split(',').map((x) => x.trim())).map(([, nome, url]) => [nome, url]));
caso('aviso tem os botões Aprovar e Esconder', botoes.Aprovar && botoes.Esconder, botoes);

// ---------- botões ----------
const html = await fetch(botoes.Aprovar).then((r) => r.text());
caso('abrir o link no navegador (GET) só mostra o botão, não aprova', html.includes('<form method="post">') && (await api('/api/mensagens')).mensagens.find((m) => m.tx === hash.toLowerCase()).texto === null);
const trocado = botoes.Aprovar.replace(/t=([0-9a-f])/, (_, c) => 't=' + (c === '0' ? '1' : '0'));
caso('link com token errado é recusado (403)', (await fetch(trocado, { method: 'POST' })).status === 403);
const acaoTrocada = botoes.Esconder.replace('acao=esconder', 'acao=aprovar');
caso('token do Esconder não serve para Aprovar (403)', (await fetch(acaoTrocada, { method: 'POST' })).status === 403);
const outra = (await api('/api/mensagens')).mensagens.find((m) => m.tx !== hash.toLowerCase() && m.texto);
const outraUrl = botoes.Aprovar.replace(/tx=0x[0-9a-f]+/, 'tx=' + outra.tx);
caso('token de uma mensagem não serve para outra (403)', (await fetch(outraUrl, { method: 'POST' })).status === 403);

const r1 = await fetch(botoes.Aprovar, { method: 'POST' });
caso('botão Aprovar funciona', r1.status === 200 && (await r1.text()).includes('aprovada'));
const aprovada = (await api('/api/mensagens')).mensagens.find((m) => m.tx === hash.toLowerCase());
caso('depois de aprovada, o texto aparece no site', aprovada.texto === T && !aprovada.oculta && !aprovada.emRevisao, aprovada);

const r2 = await fetch(botoes.Esconder, { method: 'POST' });
caso('botão Esconder funciona (mudou de ideia depois de aprovar)', r2.status === 200);
const escondida = (await api('/api/mensagens')).mensagens.find((m) => m.tx === hash.toLowerCase());
caso('escondida: some do site e não aparece como "esperando aprovação"', escondida.texto === null && escondida.oculta && !escondida.emRevisao, escondida);

console.log(`\n${ok} casos ok na moderação`);
