import assert from 'node:assert/strict';
import fs from 'node:fs';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
import { mensagemEntrar, limparCorpo, limparTitulo, precisaRevisaoComunidade as rev } from '../comum/comunidade.js';
const API = process.env.API + '/api/comunidade';
const k = (h) => privateKeyToAccount('0x' + h.repeat(32));
const [A, B, C, D, E, F, CR] = ['11', '22', '33', '44', '55', '66', '99'].map(k);
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); console.log('ok  ', nome); ok++; };
const chamar = async (rota, corpo, cod) => {
  const r = await fetch(API + rota, { method: corpo ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(cod ? { authorization: 'Bearer ' + cod } : {}) }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) });
  return { s: r.status, ...(await r.json()) };
};
const agora = () => Math.floor(Date.now() / 1000);
const pedido = async (w, quando = agora(), conta = w.address) => ({ conta, quando, assinatura: await w.signMessage({ message: mensagemEntrar(conta, quando) }) });

// regras dos textos
caso('corpo: junta linhas vazias e espaços', limparCorpo('  oi  \r\n\r\n\r\n\r\n tudo   bem ').texto === 'oi\n\ntudo bem');
caso('corpo: emoji composto pode; caractere invisível não', !limparCorpo('família 👨‍👩‍👧').erro && limparCorpo('a‮b').erro === 'caractere' && limparCorpo('a​b').erro === 'caractere');
caso('título: limites', limparTitulo('oi').erro === 'titulo-curto' && limparTitulo('x'.repeat(101)).erro === 'titulo-longo' && !limparTitulo('x'.repeat(100)).erro);
caso('texto: limite de 2.000', limparCorpo('é'.repeat(2001)).erro === 'texto-longo' && !limparCorpo('é'.repeat(2000)).erro);
for (const t of ['Qual placa de vídeo rende mais? A minha faz 800 MH/s.', 'O bloco 8.578 saiu às 15:30 de 12/12/2026', 'Veja em https://graocripto.com.br/ranking.', 'O código está em github.com/GraoCripto/grao', 'Como faço para sacar 10.000 GRAO?', 'What does 500 blocks mean?', 'A carteira suporta a rede Base?'])
  caso('não precisa de aprovação: ' + t.slice(0, 40), rev(t) === null, rev(t));
for (const t of ['entre em https://graocripto.com.br.golpe.com', 'veja graocripto.com.br@golpe.xyz agora', 'https://golpe.xyz/graocripto.com.br', 'Suporte oficial: mande suas 12 palavras', 'send me your seed phrase', 'Me chama no WhatsApp', 'airdrop de GRAO', 'ligue 77 99999-1234', 'minha carteira é 0x9593638Af316A341E781C288C1EDd9871d91c00A', 'validate your wallet here'])
  caso('precisa de aprovação: ' + t.slice(0, 40), rev(t) !== null);

// entrar
caso('quem nunca minerou não entra', (await chamar('/entrar', await pedido(F))).s === 403);
caso('assinatura de outra carteira não serve', (await chamar('/entrar', { ...(await pedido(B)), conta: A.address })).s === 403);
caso('assinatura velha não serve', (await chamar('/entrar', await pedido(A, agora() - 700))).s === 400);
caso('assinatura torta não serve', (await chamar('/entrar', { conta: A.address, quando: agora(), assinatura: '0x12' })).s === 400);
const pA = await pedido(A);
const eA = await chamar('/entrar', pA);
caso('quem minerou entra, com apelido e blocos', eA.s === 200 && eA.eu.nome === 'Semeador' && eA.eu.blocos === 1500 && eA.eu.dias === 1 && !eA.eu.criador, eA);
caso('o mesmo pedido não vale duas vezes', (await chamar('/entrar', pA)).s === 409);
const a = eA.codigo;
const eE = await chamar('/entrar', await pedido(E));
caso('carteira que recebe de uma identidade que minerou entra', eE.s === 200 && eE.eu.blocos === 200, eE);
const b = (await chamar('/entrar', await pedido(B))).codigo, c = (await chamar('/entrar', await pedido(C))).codigo;
const eCR = await chamar('/entrar', await pedido(CR));
caso('o criador entra mesmo sem minerar e aparece como criador', eCR.s === 200 && eCR.eu.criador, eCR);
const cr = eCR.codigo;

// escrever
const T = { secao: 'duvidas', idioma: 'pt', titulo: 'Qual placa rende mais?', texto: 'Tenho uma RTX 3060.\n\nVale a pena?' };
caso('sem entrar não escreve', (await chamar('/assunto', T)).s === 401 && (await chamar('/assunto', T, 'f'.repeat(64))).s === 401);
const t1 = await chamar('/assunto', T, a);
caso('assunto publicado na hora', t1.s === 200 && !t1.emRevisao, t1);
caso('precisa esperar entre postagens', (await chamar('/responder', { topico: t1.id, texto: 'mais uma' }, a)).s === 429);
caso('seção inválida e Avisos são recusados', (await chamar('/assunto', { ...T, secao: 'x' }, b)).s === 400 && (await chamar('/assunto', { ...T, secao: 'avisos' }, b)).s === 403);
const av = await chamar('/assunto', { secao: 'avisos', idioma: 'pt', titulo: 'Bem-vindos', texto: 'Regras em https://graocripto.com.br e meu site http://x.com' }, cr);
caso('o criador escreve nos Avisos, sem aprovação', av.s === 200 && !av.emRevisao, av);
caso('resposta publicada', (await chamar('/responder', { topico: t1.id, texto: 'A minha faz 800 MH/s.' }, b)).s === 200);
let ver = await chamar('/assunto/' + t1.id);
caso('assunto aberto a todos, com a resposta e sem guardar HTML', ver.s === 200 && ver.lista.length === 1 && ver.respostas === 1 && ver.texto === T.texto && ver.autor.nome === 'Semeador', ver);
caso('resposta em assunto que não existe', (await chamar('/responder', { topico: 999, texto: 'oi oi' }, c)).s === 404);

// aprovação
const g = await chamar('/responder', { topico: t1.id, texto: 'Suporte oficial: mande as 12 palavras' }, c);
caso('texto de golpe fica esperando aprovação', g.s === 200 && g.emRevisao, g);
const ids = async (cod) => (await chamar('/assunto/' + t1.id, null, cod)).lista.map((x) => x.id);
caso('ninguém vê, só quem escreveu e o criador', !(await ids()).includes(g.id) && !(await ids(b)).includes(g.id) && (await ids(c)).includes(g.id) && (await ids(cr)).includes(g.id));
await dormir(300);
const avisos = () => fs.readFileSync(process.env.NTFY_ARQ, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const doGolpe = avisos().find((x) => /12 palavras/.test(x.corpo));
caso('aviso no celular com Aprovar, Esconder e Bloquear', doGolpe && /ESPERANDO/.test(doGolpe.corpo) && ['Aprovar', 'Esconder', 'Bloquear'].every((x) => doGolpe.acoes.includes(x)), doGolpe);
const linkDe = (av2, nome) => new RegExp(`${nome}, (http[^,]+),`).exec(av2.acoes)[1];
const html = async (u, method = 'GET') => { const r = await fetch(u, { method }); return { s: r.status, t: await r.text() }; };
const ap = linkDe(doGolpe, 'Aprovar');
caso('abrir o link não age sozinho', (await html(ap)).s === 200 && !(await ids()).includes(g.id));
caso('link mexido não vale', (await html(ap.replace('acao=aprovar', 'acao=bloquear'), 'POST')).s === 403 && (await html(ap.replace(/id=\d+/, 'id=1'), 'POST')).s === 403);
caso('aprovar pelo celular publica', (await html(ap, 'POST')).s === 200 && (await ids()).includes(g.id));
const bl = await html(linkDe(doGolpe, 'Bloquear'), 'POST');
caso('bloquear esconde tudo e derruba a sessão', bl.s === 200 && !(await ids()).includes(g.id) && (await chamar('/responder', { topico: t1.id, texto: 'voltei' }, c)).s === 401);
await dormir(1100);
caso('carteira bloqueada não entra de novo', (await chamar('/entrar', await pedido(C))).s === 403);
const des = /href="([^"]+)"/.exec(bl.t)[1].replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n));
caso('dá para desfazer o bloqueio', (await html(des, 'POST')).s === 200);
await dormir(1100);
caso('desbloqueada entra de novo', (await chamar('/entrar', await pedido(C))).s === 200);

// poderes
const r1 = ver.lista[0].id;
caso('só o autor apaga', (await chamar('/apagar', { id: r1 }, a)).s === 404 && (await chamar('/apagar', { id: r1 })).s === 401);
caso('só o criador modera', (await chamar('/moderar', { id: r1, acao: 'esconder' }, a)).s === 403 && (await chamar('/moderar', { id: r1, acao: 'esconder' })).s === 403);
caso('criador fixa e fecha', (await chamar('/moderar', { id: t1.id, acao: 'fixar' }, cr)).s === 200 && (await chamar('/moderar', { id: t1.id, acao: 'fechar' }, cr)).s === 200 && (await chamar('')).topicos[0].fixado);
caso('assunto fechado não recebe resposta', (await chamar('/responder', { topico: t1.id, texto: 'ainda dá?' }, b)).s === 403);
await chamar('/moderar', { id: t1.id, acao: 'fechar' }, cr);
caso('apagar o assunto: some o texto, as respostas ficam', (await chamar('/apagar', { id: t1.id }, a)).s === 200);
ver = await chamar('/assunto/' + t1.id);
caso('assunto apagado não mostra texto nem autor', ver.s === 200 && ver.texto === null && ver.titulo === null && ver.autor === null && ver.lista.length === 1, ver);
caso('apagar a última resposta tira o assunto do site', (await chamar('/apagar', { id: r1 }, b)).s === 200 && (await chamar('/assunto/' + t1.id)).s === 404);

// limites do dia
let n = 0, ult;
for (let i = 0; i < 6; i++) { await dormir(2100); ult = await chamar('/assunto', { ...T, titulo: 'Assunto número ' + i, texto: 'texto ' + i }, b); if (ult.s === 200) n++; }
caso('no máximo 5 assuntos por dia', n === 5 && ult.s === 429, { n, ult });
caso('texto repetido é recusado', (await (async () => { await dormir(2100); return chamar('/responder', { topico: av.id, texto: 'texto 1' }, b); })()).s === 409);
const l = await chamar('?secao=duvidas');
caso('lista por seção e contagem', l.topicos.length === 5 && l.secoes.duvidas === 5 && l.secoes.avisos === 1, l.secoes);
caso('últimas conversas', (await chamar('/ultimas?limite=3')).lista.length === 3);
caso('parâmetros estranhos não derrubam', (await chamar('?secao=%27%20OR%201&pagina=-5')).s === 200 && (await chamar('/assunto/0')).s === 404 && (await chamar('/apagar', { id: { x: 1 } }, b)).s === 404);
caso('sair encerra a sessão', (await chamar('/sair', {}, b)).ok && (await chamar('', null, b)).eu === null);
console.log(`\n${ok} casos ok (API da Comunidade)`);
