// Fazenda e Cápsula pela API. Os pagamentos são linhas postas direto no banco de teste e o relógio anda por
// um arquivo (HORA_TESTE_ARQ): nada encosta na rede.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
import { mensagemEntrar } from '../comum/comunidade.js';
import * as R from '../comum/fazenda.js';
import * as K from '../comum/capsula.js';
import { request as httpReq } from 'node:http';
const Banco = createRequire(new URL('../servidor/package.json', import.meta.url))('better-sqlite3');
const db = new Banco(process.env.BANCO);
const API = process.env.API;
const w = (h) => privateKeyToAccount('0x' + h.repeat(32));
const [A, B, C, F, CR, D] = ['11', '22', '33', '66', '99', '44'].map(w);
let ok = 0, desloc = 0, nTx = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); console.log('ok  ', nome); ok++; };
const andar = (s) => { desloc += s; fs.writeFileSync(process.env.HORA_TESTE_ARQ, String(desloc)); };
const agora = () => Math.floor(Date.now() / 1000) + desloc;
const req = async (p, corpo, cod) => { const r = await fetch(API + p, { method: corpo ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(cod ? { authorization: 'Bearer ' + cod } : {}) }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) }); return { s: r.status, ...(await r.json()) }; };
// o site recusa (409) dois pedidos de entrada da mesma carteira no mesmo segundo: espera o segundo virar
const entrar = async (x) => {
  for (let i = 0; ; i++) {
    const quando = Math.floor(Date.now() / 1000), r = await req('/api/comunidade/entrar', { conta: x.address, quando, assinatura: await x.signMessage({ message: mensagemEntrar(x.address, quando) }) });
    if (r.s !== 409 || i === 3) return r.codigo;
    await new Promise((ok) => setTimeout(ok, 1050));
  }
};
const f = (acao, corpo, cod) => req('/api/fazenda/' + acao, corpo, cod);
const minha = (cod) => req('/api/fazenda/minha', null, cod);
const queimar = (ref, grao, { paraMin = 0n, recebedor = '0x' + '0'.repeat(40) } = {}) => {
  const v = BigInt(grao) * 10n ** 18n;
  db.prepare('INSERT INTO pagamentos (tx, log, bloco, ref, pagador, recebedor, valor, para_recebedor, queimado, para_mineradores) VALUES (?,0,1,?,?,?,?,?,?,?)').run('0xt' + ++nTx, ref, A.address.toLowerCase(), recebedor, String(v), '0', String(v - paraMin), String(paraMin));
};
andar(0);

// ---------------- regras puras
const sorteio = (l) => { let i = 0; return () => l[i++ % l.length]; };
let validos = 0; for (let i = 0; i < 20000; i++) { const p = () => [12, 4, 5, 4].map((n) => Math.floor(Math.random() * n)).join('.'); if (R.genesDe(R.cruzar(p(), p(), Math.random))) validos++; }
caso('20 mil cruzamentos dão sempre um café válido', validos === 20000, validos);
caso('café inválido é recusado', !R.genesDe('12.0.0.0') && !R.genesDe('00.0.0.0') && !R.genesDe('1.4.0.0') && !R.genesDe('__proto__') && !R.genesDe(null));
caso('cor do meio do caminho', R.cruzar('0.0.0.0', '4.0.0.0', sorteio([0.7, 0.1, 0.1, 0.1, 0.1])) === '2.0.0.0');
{ // todo café é alcançável a partir do Arábica e do Bourbon
  const tem = new Set([R.ARABICA, R.BOURBON]);
  for (let i = 0; i < 60000 && tem.size < R.TOTAL_CAFES; i++) { const l = [...tem]; const p = () => l[Math.floor(Math.random() * l.length)]; tem.add(R.cruzar(p(), p(), Math.random)); }
  caso('dá para chegar em todos os 960 cafés cruzando', tem.size === R.TOTAL_CAFES, tem.size);
}
const base = { c: '0.0.0.0', falta: 6 * 3600, ult: 0, agua: 0 };
{ const regada = { ...base, agua: 10800 }; let x = regada; for (let s = 600; s <= 7200; s += 600) x = R.crescer(x, s);
  caso('crescer em um passo ou em muitos dá no mesmo', x.falta === 7200 && R.crescer(regada, 7200).falta === 7200, x); }
caso('espera regada: 3 h em dobro', R.esperaDe({ ...base, agua: 10800 }, 0) === 10800 && R.esperaDe(base, 0) === 21600);
caso('semana vira na segunda à meia-noite de Brasília', R.semanaDe(Date.UTC(2026, 11, 28, 3) / 1000) === R.semanaDe(Date.UTC(2026, 11, 28, 2, 59) / 1000) + 1 && new Date(R.fimDaSemana(R.semanaDe(Date.UTC(2026, 11, 30) / 1000)) * 1000).toISOString() === '2027-01-04T03:00:00.000Z');

// ---------------- entrada
caso('sem entrar não joga', (await minha()).s === 401 && (await f('plantar', { x: 6, y: 5, cafe: R.ARABICA })).s === 401);
caso('quem nunca minerou não entra', !(await entrar(F)));
const a = await entrar(A), b = await entrar(B), c = await entrar(C), cr = await entrar(CR);
let m = await minha(a);
caso('fazenda nova', m.s === 200 && m.lotes.length === 6 && m.T === 12 && m.casa.nivel === 1 && m.nivel === 1 && m.sacas === 10 && m.adubo === 3 && m.sementes[R.BOURBON] === 2 && m.grao === 0 && m.nome === 'Semeador' && m.dias === 1, m);
caso('ação desconhecida ou do protótipo não existe', (await f('constructor', {}, a)).s === 404 && (await f('toString', {}, a)).s === 404);

// ---------------- plantar, regar, adubar, colher
caso('lote fora da fazenda', (await f('plantar', { x: 9, y: 9, cafe: R.ARABICA }, a)).s === 400 && (await f('plantar', { x: 1, y: 1, cafe: R.ARABICA }, a)).s === 400 && (await f('plantar', { x: '6', y: 5, cafe: R.ARABICA }, a)).s === 400);
caso('semente que não tem', (await f('plantar', { x: 6, y: 5, cafe: '5.0.0.0' }, a)).s === 400 && (await f('plantar', { x: 6, y: 5, cafe: 'constructor' }, a)).s === 400);
m = await f('plantar', { x: 6, y: 5, cafe: R.ARABICA }, a);
caso('plantou', m.s === 200 && m.fazenda.lotes[0].falta === 21600);
caso('lote ocupado', (await f('plantar', { x: 6, y: 5, cafe: R.ARABICA }, a)).s === 400);
caso('não colhe antes da hora', (await f('colher', { x: 6, y: 5 }, a)).s === 400);
await f('regar', { x: 6, y: 5 }, a);
caso('não rega duas vezes', (await f('regar', { x: 6, y: 5 }, a)).s === 400);
andar(3600); m = await minha(a);
caso('regada cresce em dobro', Math.abs(m.lotes[0].falta - 14400) <= 6, m.lotes[0]);
m = await f('adubar', { x: 6, y: 5 }, a);
caso('adubo adianta 2 horas', Math.abs(m.fazenda.lotes[0].falta - 7200) <= 8 && m.fazenda.adubo === 2);
andar(3700);
m = await f('colher', { x: 6, y: 5 }, a);
caso('colheu 3 sacas', m.s === 200 && m.sacas === 3 && m.fazenda.sacas === 13 && m.fazenda.colheitas === 1 && !m.fazenda.lotes[0].c && m.fazenda.lotes[0].x === 6 && m.vila.colhidas === 3, m);
caso('não colhe duas vezes', (await f('colher', { x: 6, y: 5 }, a)).s === 400);
await f('plantar', { x: 7, y: 5, cafe: R.BOURBON }, a); andar(7 * 3600);
m = await f('colher', { x: 7, y: 5 }, a);
caso('semente especial colhida devolve duas', m.fazenda.sementes[R.BOURBON] === 3, m.fazenda.sementes);

// ---------------- cruzar e dar nome
caso('não cruza o mesmo café', (await f('cruzar', { a: R.ARABICA, b: R.ARABICA }, a)).s === 400);
const antes = m.fazenda.sacas;
m = await f('cruzar', { a: R.ARABICA, b: R.BOURBON }, a);
caso('cruzou: gastou 5 sacas e 1 semente', m.s === 200 && R.genesDe(m.cafe) && m.fazenda.sacas === antes - 5, m);
let novo = m.novo ? m.cafe : null;
for (let i = 0; i < 60 && !novo; i++) {
  db.prepare("UPDATE fazendas SET estado = json_set(estado, '$.sacas', 50, '$.sementes', json(?)) WHERE conta = ?").run(JSON.stringify({ [R.BOURBON]: 5 }), A.address.toLowerCase());
  m = await f('cruzar', { a: R.ARABICA, b: R.BOURBON }, a); if (m.novo) novo = m.cafe;
}
caso('descobriu um café novo', novo && m.fazenda.descobertas === 1 && m.fazenda.sementes[novo] >= 1, m);
caso('outro não dá o nome', (await f('nomear', { cafe: novo, nome: 'Roubado' }, b)).s === 403);
for (const nome of ['ab', 'Café Oficial', 'x'.repeat(21), '<b>oi</b>', 'golpe.com', 'Arabica']) caso('nome recusado: ' + nome.slice(0, 14), (await f('nomear', { cafe: novo, nome }, a)).s === 400);
caso('deu o nome', (await f('nomear', { cafe: novo, nome: 'Pôr do Sol' }, a)).s === 200);
caso('não troca o nome', (await f('nomear', { cafe: novo, nome: 'Outro' }, a)).s === 400);
let cat = await req('/api/fazenda/cafes');
caso('catálogo mostra o nome e quem descobriu', cat.lista.some((x) => x.id === novo && x.nome === 'Pôr do Sol' && x.de === 'Semeador') && cat.total === 960);
caso('só o criador apaga nome', (await f('apagar-nome', { cafe: novo }, b)).s === 403 && (await f('apagar-nome', { cafe: novo }, cr)).s === 200);
caso('depois de apagado, quem descobriu escolhe outro', (await f('nomear', { cafe: novo, nome: 'Lua Cheia' }, a)).s === 200);

// ---------------- GRAO: só a queima certa conta
const ref = R.refDaFazenda(A.address);
caso('sem GRAO não compra', (await f('comprar', { item: 'adubo' }, a)).s === 400);
queimar(ref, 5000, { recebedor: B.address.toLowerCase() }); queimar(ref, 5000, { paraMin: 10n ** 18n });
caso('pagamento que não queima tudo não conta', (await minha(a)).grao === 0);
queimar(ref, 20000);
caso('queima vira recarga', (await minha(a)).grao === 20000);
let ad = (await minha(a)).adubo; m = await f('comprar', { item: 'adubo' }, a);
caso('comprou adubo', m.fazenda.adubo === ad + 3 && m.fazenda.grao === 19000);
caso('comprou enfeite e pôs no mapa', (await f('colocar', { item: 'ipe', x: 10, y: 10 }, a)).fazenda.coisas.some((k) => k.id === 'ipe' && k.x === 10));
caso('não põe em cima de outro, fora da terra nem em lugar quebrado', (await f('colocar', { item: 'ipe', x: 10, y: 10 }, a)).s === 400 && (await f('colocar', { item: 'ipe', x: 12, y: 3 }, a)).s === 400 && (await f('colocar', { item: 'ipe', x: 0, y: -1 }, a)).s === 400 && (await f('colocar', { item: 'ipe', x: 9.5, y: 9 }, a)).s === 400 && (await minha(a)).grao === 15000);
const g = await req('/api/fazenda'), est = g.estacao;
caso('enfeite só na estação dele', (await f('colocar', { item: R.ESTACOES.find((x) => x.id !== est.id).enfeite, x: 0, y: 9 }, a)).s === 400 && (await f('colocar', { item: 'toString', x: 0, y: 9 }, a)).s === 400 && (await f('colocar', { item: 'arvoremina', x: 0, y: 9 }, a)).s === 400 && (await f('colocar', { item: est.enfeite, x: 0, y: 9 }, a)).s === 200);
m = await f('comprar', { item: 'semente-estacao' }, a);
caso('semente da estação', m.fazenda.sementes[est.semente] >= 2 && m.fazenda.grao === 6000, m.fazenda);
caso('a recarga acaba', (await f('colocar', { item: 'trator', x: 4, y: 9 }, a)).s === 400 && (await minha(a)).grao === 6000);

// ---------------- mapa: lotes sem limite, terreno, áreas, casa, terreiro
const por = (conta, campos) => { for (const [k, v] of Object.entries(campos)) db.prepare(`UPDATE fazendas SET estado = json_set(estado, '$.${k}', json(?)) WHERE conta = ?`).run(JSON.stringify(v), conta.address.toLowerCase()); };
const colheitas = (conta, n) => db.prepare('UPDATE fazendas SET colheitas = ? WHERE conta = ?').run(n, conta.address.toLowerCase());
const pegarS = async (cod) => (await minha(cod)).sacas;
por(A, { sacas: 39 });
m = await f('arar', { x: 6, y: 7 }, a);
caso('lote novo custa 3 sacas por lote que já tem', m.s === 200 && m.fazenda.lotes.length === 7 && m.fazenda.sacas === 21);
m = await f('arar', { x: 7, y: 7 }, a);
caso('o seguinte é mais caro e sem sacas não faz', m.fazenda.sacas === 0 && (await f('arar', { x: 8, y: 7 }, a)).s === 400);
caso('sem sacas não aumenta, não abre, não amplia nem pinta', (await f('terreno', {}, a)).s === 400 && (await f('zona', { zona: 'morro' }, a)).s === 400 && (await f('casa', { ampliar: true }, a)).s === 400 && (await f('casa', { parede: 1, telhado: 1, porta: 1 }, a)).s === 400);

const d = await entrar(D); await minha(d); por(D, { sacas: 100000 });
caso('não ara em cima da casa, de lote ou fora', (await f('arar', { x: 2, y: 3 }, d)).s === 400 && (await f('arar', { x: 6, y: 5 }, d)).s === 400 && (await f('arar', { x: 12, y: 0 }, d)).s === 400 && (await f('arar', { x: -1, y: 0 }, d)).s === 400 && (await f('arar', {}, d)).s === 400);
m = await f('terreno', {}, d);
caso('terreno cresce de 12 para 16 por 60 sacas', m.fazenda.T === 16 && m.fazenda.sacas === 100000 - 60);
{ let n = 0, gasto = 0; const antes = m.fazenda.sacas;
  for (let y = 8; y < 16; y++) for (let x = 0; x < 16; x++) { const r = await f('arar', { x, y }, d); if (r.s === 200) { gasto += 3 * (6 + n); n++; m = r; } }
  caso('passa muito dos 12 lotes antigos', n === 128 && m.fazenda.lotes.length === 134 && m.fazenda.sacas === antes - gasto, [n, m.fazenda.lotes.length]); }
caso('beira do rio pede 5 cafés descobertos', (await f('zona', { zona: 'rio' }, d)).s === 400 && (await f('zona', { zona: 'constructor' }, d)).s === 400);
db.prepare('UPDATE fazendas SET descobertas = 5 WHERE conta = ?').run(D.address.toLowerCase());
let s1_ = await pegarS(d);
for (const z of ['morro', 'rio', 'pomar']) await f('zona', { zona: z }, d);
m = await minha(d);
caso('abriu as três áreas, cada uma uma vez', m.zonas.length === 3 && m.sacas === s1_ - 260 && (await f('zona', { zona: 'morro' }, d)).s === 400);
await f('arar', { x: 3, y: -3 }, d); await f('arar', { x: -3, y: 3 }, d);
por(D, { sementes: { '9.3.4.3': 3, [R.BOURBON]: 2 } });
await f('plantar', { x: 3, y: -3, cafe: '9.3.4.3' }, d); await f('plantar', { x: -3, y: 3, cafe: R.ARABICA }, d);
m = await f('plantar', { todos: true, cafe: '9.3.4.3' }, d);
caso('plantar tudo para quando a semente acaba', m.n === 2 && !m.fazenda.sementes['9.3.4.3'] && (await f('plantar', { todos: true, cafe: '9.3.4.3' }, d)).s === 400);
m = await f('plantar', { todos: true, cafe: R.ARABICA }, d);
caso('plantar tudo com Arábica enche o resto', m.n === 132 && (await f('plantar', { todos: true, cafe: R.ARABICA }, d)).s === 400, m.n);
m = await f('regar', { todos: true }, d);
{ const em = (x, y) => m.fazenda.lotes.find((l) => l.x === x && l.y === y).agua;
  caso('regar tudo molha todas; no rio dura 6 horas', m.n === 136 && em(-3, 3) === 21600 && em(3, -3) === 10800 && (await f('regar', { todos: true }, d)).s === 400, [m.n, em(-3, 3)]); }
caso('lote com planta não muda de lugar', (await f('mover', { x: 6, y: 5, px: 0, py: 0 }, d)).s === 400);
caso('nada pronto: colher tudo é recusado', (await f('colher', { todos: true }, d)).s === 400);
andar(20 * 3600); s1_ = await pegarS(d);
m = await f('colher', { todos: true }, d);
const raro = R.sacasDe('9.3.4.3'), noMorro = Math.ceil(raro * 1.3);
caso('colher tudo: morro rende 30% a mais no raro', m.pes === 136 && m.sacas === 133 * 3 + 2 * raro + noMorro && m.fazenda.sacas === s1_ + m.sacas && m.fazenda.sementes['9.3.4.3'] === 6 && m.lista.length === 136, [m.pes, m.sacas]);
caso('colher tudo não paga duas vezes', (await f('colher', { todos: true }, d)).s === 400);
{ await f('plantar', { todos: true, cafe: R.ARABICA }, d); andar(7 * 3600); const antes = await pegarS(d);
  const r = await Promise.all(Array.from({ length: 6 }, () => f('colher', { todos: true }, d)));
  caso('seis "colher tudo" juntos pagam uma vez', r.filter((x) => x.s === 200).length === 1 && await pegarS(d) === antes + 136 * 3); }
colheitas(D, 0);
caso('nível trava a vaca e o terreiro', (await f('colocar', { item: 'vaca', x: -5, y: -5 }, d)).s === 400 && (await f('colocar', { item: 'terreiro', x: 9, y: 0 }, d)).s === 400);
colheitas(D, 27);
s1_ = await pegarS(d);
await f('colocar', { item: 'vaca', x: -5, y: -5 }, d); m = await f('colocar', { item: 'vaca', x: 5, y: 0 }, d);
caso('a segunda vaca custa mais', m.s === 200 && s1_ - m.fazenda.sacas === 80 + 96, s1_ - m.fazenda.sacas);
caso('vaca nova ainda não rendeu', (await f('colher', { x: 5, y: 0 }, d)).s === 400);
caso('pôs o terreiro', (await f('colocar', { item: 'terreiro', x: 12, y: 0 }, d)).s === 200);
caso('só um terreiro, e nada cabe em cima dele', (await f('colocar', { item: 'terreiro', x: 9, y: 3 }, d)).s === 400 && (await f('colocar', { item: 'flores', x: 14, y: 2 }, d)).s === 400);
s1_ = await pegarS(d);
caso('secar: quantidade inválida', (await f('torrar', { n: 1 }, d)).s === 400 && (await f('torrar', { n: 1e6 }, d)).s === 400 && (await f('torrar', { n: 10.5 }, d)).s === 400 && (await f('torrar', { n: -10 }, d)).s === 400);
m = await f('torrar', { n: 101 }, d);
caso('pôs 101 sacas para secar', m.fazenda.sacas === s1_ - 101 && m.fazenda.torra.falta === 14400 && (await f('torrar', {}, d)).s === 400);
andar(86400);
m = await f('torrar', {}, d);
caso('voltaram 151, uma vez só', m.saiu === 151 && m.fazenda.sacas === s1_ + 50 && (await f('torrar', {}, d)).s === 400);
m = await f('colher', { todos: true }, d);
caso('vacas: 6 na sede, 12 no pomar', m.sacas === 18 && m.pes === 0 && (await f('colher', { x: 5, y: 0 }, d)).s === 400, m.sacas);
// mover e guardar
m = await f('mover', { x: 5, y: 0, px: -6, py: -6 }, d);
caso('mudar a vaca de lugar não rende na hora', m.s === 200 && (await f('colher', { x: -6, y: -6 }, d)).s === 400);
caso('mudou a casa, por qualquer canto dela', (await f('mover', { x: 4, y: 4, px: 0, py: 0 }, d)).fazenda.casa.x === 0);
caso('casa não vai para cima de lote nem para fora', (await f('mover', { x: 0, y: 0, px: 4, py: 4 }, d)).s === 400 && (await f('mover', { x: 0, y: 0, px: 13, py: 0 }, d)).s === 400);
caso('casa anda um passo, por cima dela mesma', (await f('mover', { x: 0, y: 0, px: 1, py: 0 }, d)).s === 200);
caso('lote vazio muda de lugar; lugar vazio não', (await f('mover', { x: 6, y: 5, px: 15, py: 0 }, d)).s === 200 && (await f('mover', { x: 6, y: 5, px: 14, py: 0 }, d)).s === 400);
s1_ = await pegarS(d); await f('colocar', { item: 'poco', x: 6, y: 0 }, d);
m = await f('guardar', { x: 6, y: 0 }, d);
caso('guardou o poço', m.fazenda.guardados.poco === 1 && m.fazenda.sacas === s1_ - 30);
m = await f('colocar', { item: 'poco', x: 6, y: 0 }, d);
caso('pôr de novo é grátis', m.guardado && !m.fazenda.guardados.poco && m.fazenda.sacas === s1_ - 30);
caso('bicho, casa, lote, terreiro e árvore da mineração não se guardam', (await Promise.all([[-6, -6], [1, 0], [15, 0], [12, 0], [7, 1]].map(([x, y]) => f('guardar', { x, y }, d)))).every((r) => r.s === 400));
// casa
s1_ = await pegarS(d);
for (let i = 0; i < 4; i++) m = await f('casa', { ampliar: true }, d);
caso('casa vai até o tamanho 5', m.fazenda.casa.nivel === 5 && m.fazenda.sacas === s1_ - 1160 && (await f('casa', { ampliar: true }, d)).s === 400);
m = await f('casa', { parede: 4, telhado: 2, porta: 7 }, d);
caso('pintou por 10 sacas', m.fazenda.casa.parede === 4 && m.fazenda.casa.telhado === 2 && m.fazenda.sacas === s1_ - 1170);
caso('mesma cor ou cor de fora são recusadas', (await f('casa', { parede: 4, telhado: 2, porta: 7 }, d)).s === 400 && (await f('casa', { parede: 8, telhado: 2, porta: 7 }, d)).s === 400 && (await f('casa', { parede: '<x>', telhado: 2, porta: 7 }, d)).s === 400 && (await f('casa', {}, d)).s === 400);
// fazenda enorme: o servidor aguenta?
{ const muitos = []; for (let y = 0; y < 60; y++) for (let x = 20; x < 70; x++) muitos.push({ x, y }); por(D, { T: 120, lotes: muitos });
  caso('3.000 lotes: não faz mais', (await f('arar', { x: 0, y: 100 }, d)).s === 400);
  await f('plantar', { todos: true, cafe: R.ARABICA }, d);
  const t0 = Date.now(); m = await f('regar', { todos: true }, d); const ms = Date.now() - t0;
  caso('regar 3.000 de uma vez em menos de 1 segundo', m.n === 3000 && ms < 1000, ms); console.log('     levou', ms, 'ms, resposta de', Math.round(JSON.stringify(m).length / 1024), 'KB'); }
db.prepare('DELETE FROM fazenda_semana WHERE conta = ?').run(D.address.toLowerCase());
db.prepare('DELETE FROM fazenda_metas').run();
por(A, { sacas: 5 });

// ---------------- mineração dá adubo
ad = (await minha(b)).adubo;
db.prepare('UPDATE contas SET blocos = blocos + 65 WHERE conta = ?').run(B.address.toLowerCase());
m = await minha(b);
caso('65 blocos minerados: 2 adubos, faltam 25', m.adubo === ad + 2 && m.faltaBlocos === 25 && m.avisos[0].tipo === 'mineracao', m);
caso('não paga o mesmo bloco de novo', (await minha(b)).adubo === ad + 2);
db.prepare('UPDATE contas SET blocos = blocos + 9000 WHERE conta = ?').run(B.address.toLowerCase());
caso('adubo da mineração para em 20', (await minha(b)).adubo === 20);

// ---------------- vizinhos
caso('não ajuda a si mesmo nem quem não tem fazenda', (await f('ajudar', { conta: A.address }, a)).s === 400 && (await f('ajudar', { conta: F.address }, a)).s === 404);
caso('nada para regar', (await f('ajudar', { conta: B.address }, a)).s === 400);
await f('plantar', { x: 6, y: 5, cafe: R.ARABICA }, b);
m = await f('ajudar', { conta: B.address }, a);
caso('regou o vizinho e ganhou 1 saca', m.s === 200 && m.regadas === 1 && m.fazenda.sacas === 6);
m = await minha(b);
caso('o vizinho vê quem ajudou', m.lotes[0].agua > 10000 && m.avisos[0].tipo === 'ajuda' && m.avisos[0].nome === 'Semeador', m.avisos);
andar(4 * 3600);
caso('uma ajuda por dia para cada vizinho', (await f('ajudar', { conta: B.address }, a)).s === 400);
await minha(c);
m = await f('presentear', { conta: C.address, cafe: est.semente }, a);
caso('deu semente de presente', m.s === 200 && (await minha(c)).sementes[est.semente] === 1);
caso('não dá o que não tem', (await f('presentear', { conta: C.address, cafe: '9.3.4.3' }, a)).s === 400 && (await f('presentear', { conta: C.address, cafe: R.ARABICA }, a)).s === 400);
const v = await req('/api/fazenda/ver/' + A.address);
caso('visita não mostra sementes nem GRAO', v.s === 200 && v.lotes.length === 8 && v.coisas.some((k) => k.id === 'ipe') && v.sementes === undefined && v.grao === undefined && v.sacas === undefined);

// ---------------- meta da vila
const s0 = (await req('/api/fazenda')).vila;
db.prepare('INSERT INTO fazenda_semana (semana, conta, sacas) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET sacas = sacas + excluded.sacas').run(s0.semana, C.address.toLowerCase(), s0.meta - s0.colhidas - 1);
db.prepare("UPDATE fazendas SET estado = json_set(estado, '$.lotes[0].falta', 0) WHERE conta = ?").run(B.address.toLowerCase());
const adC = (await minha(c)).adubo;
m = await f('colher', { x: 6, y: 5 }, b);
caso('meta batida constrói uma obra', m.vila.batida && m.vila.obras === 1, m.vila);
caso('todos que ajudaram ganham 3 adubos, uma vez', (await minha(c)).adubo === adC + 3 && (await minha(c)).adubo === adC + 3);
caso('quem não colheu na semana não ganha', !(await minha(cr)).avisos.length);
andar(7 * 86400);
const s1 = (await req('/api/fazenda')).vila;
caso('semana nova, meta nova pelo número de pessoas', s1.semana === s0.semana + 1 && !s1.batida && s1.colhidas === 0 && s1.meta === (() => { const x = db.prepare('SELECT COUNT(*) n, SUM(sacas) s FROM fazenda_semana WHERE semana = ?').get(s0.semana); return Math.max(60, x.n * 40, Math.round(x.s * 0.9)); })() && s1.obras === 1, s1);
andar(30 * 86400);
caso('a estação muda depois de 30 dias', (await req('/api/fazenda')).estacao.id !== est.id);
{ const n = (await minha(a)).sementes[R.BOURBON], r = await Promise.all(Array.from({ length: 8 }, () => f('plantar', { x: 8, y: 6, cafe: R.BOURBON }, a)));
  caso('oito cliques juntos plantam uma vez só', r.filter((x) => x.s === 200).length === 1 && ((await minha(a)).sementes[R.BOURBON] || 0) === n - 1); }

// ================================================================ cápsula
const chave = K.novaChave(), carta = { texto: 'Olá, Ana! '.repeat(300) + '🌱' };
const dia = (n) => new Date((agora() + n * 86400 - 3 * 3600) * 1000).toISOString().slice(0, 10);
const cap = { capa: await K.fechar(chave, 'capa', { para: 'Ana', de: 'Vó' }), corpo: await K.fechar(chave, 'corpo', carta), data: dia(400), cor: 'azul' };
for (const [n, x] of [['data de ontem', { data: dia(-1) }], ['mais de 5 anos', { data: dia(5 * 365 + 10) }], ['dia que não existe', { data: '2027-02-30' }], ['cor', { cor: 'preto' }], ['texto aberto', { corpo: 'Olá Ana' }], ['corpo enorme', { corpo: 'a'.repeat(16) + '.' + 'a'.repeat(37100) }]])
  caso('cápsula recusa: ' + n, (await req('/api/capsula', { ...cap, ...x })).s === 400);
{ // carta e desenho no tamanho máximo, com muitas quebras de linha
  const cheia = { texto: '"\n'.repeat(K.TEXTO_BYTES_MAX / 2), papel: 'noite', letra: 'maquina', desenho: 'A'.repeat(8000) };
  const r = await req('/api/capsula', { ...cap, corpo: await K.fechar(chave, 'corpo', cheia) });
  caso('carta cheia com desenho cheio cabe', r.s === 200, r);
}
{
  const { statusCode } = await new Promise((ok) => { const q = httpReq(process.env.API + '/api/capsula', { method: 'POST' }, ok); q.on('error', () => ok({})); q.end(JSON.stringify({ corpo: 'a'.repeat(41 * 1024) })); });
  caso('pedido acima de 40 KB é recusado', statusCode === 413, statusCode);
}
{ // uma grátis por dia por conexão
  const r0 = await req('/api/capsula'), junto = await Promise.all(Array.from({ length: 6 }, () => req('/api/capsula', { ...cap, gratis: true })));
  const boas = junto.filter((x) => x.s === 200);
  caso('grátis: seis pedidos juntos, só um passa', r0.gratis === true && boas.length === 1 && junto.filter((x) => x.s === 409).length === 5, junto);
  const v = await req('/api/capsula/' + boas[0].id);
  caso('grátis: já nasce lacrada, sem preço e sem entregar a carta', boas[0].preco === 0 && !boas[0].ref && v.situacao === 'lacrada' && !v.corpo && (await req('/api/capsula')).gratis === false);
  caso('grátis: o IP não fica junto da carta', db.prepare('SELECT quem FROM capsulas WHERE id = ?').get(boas[0].id).quem === null);
  const de = (ip, corpo) => fetch(API + '/api/capsula', { method: corpo ? 'POST' : 'GET', headers: { 'x-real-ip': ip }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) }).then(async (x) => ({ s: x.status, ...(await x.json()) }));
  caso('grátis: data ruim não gasta a carta do dia', (await de('9.9.9.9', { ...cap, data: dia(-1), gratis: true })).s === 400 && (await de('9.9.9.9')).gratis === true);
  caso('grátis: outra conexão tem a sua', (await de('9.9.9.9', { ...cap, gratis: true })).s === 200 && (await de('9.9.9.9', { ...cap, gratis: true })).s === 409);
  caso('grátis: o mesmo /64 de IPv6 conta como uma conexão', (await de('2804:14c:1:2:aaaa::1', { ...cap, gratis: true })).s === 200 && (await de('2804:014c:1:2:bbbb:0:0:9')).gratis === false && (await de('2804:14c:1:3::1')).gratis === true);
  caso('grátis: só vale com true', (await req('/api/capsula', { ...cap, gratis: 'sim' })).preco === 7000);
  andar(86400); caso('grátis: no dia seguinte tem outra, e o registro de ontem é apagado', (await req('/api/capsula', { ...cap, data: dia(400), gratis: true })).s === 200 && db.prepare('SELECT COUNT(DISTINCT dia) n FROM capsulas_gratis').get().n === 1);
  cap.data = dia(400);
}
{ // carta que abre hoje e resposta grátis
  const h = await req('/api/capsula', { ...cap, data: dia(0) });
  caso('para hoje custa 5.000 e, sem pagar, não entrega nada', h.preco === 5000 && !(await req('/api/capsula/' + h.id)).corpo);
  const resp = (id, x = {}) => req('/api/capsula', { ...cap, data: dia(0), resposta: id, ...x });
  caso('resposta: não vale para carta sem pagar', (await resp(h.id)).s === 409);
  queimar(h.ref, 5000);
  const a = await req('/api/capsula/' + h.id); caso('paga: abre na hora e dá direito a uma resposta grátis', a.situacao === 'aberta' && a.corpo === cap.corpo && a.respostaGratis === true);
  caso('resposta com data ruim não gasta o direito', (await resp(h.id, { data: dia(-1) })).s === 400 && (await req('/api/capsula/' + h.id)).respostaGratis === true);
  const rs = await Promise.all(Array.from({ length: 5 }, () => resp(h.id))), boa = rs.filter((x) => x.s === 200);
  caso('cinco respostas juntas: só uma é grátis', boa.length === 1 && boa[0].preco === 0 && rs.filter((x) => x.s === 409).length === 4 && (await req('/api/capsula/' + h.id)).respostaGratis === false, rs);
  const ra = await req('/api/capsula/' + boa[0].id); caso('a resposta abre hoje e não dá outra resposta grátis', ra.situacao === 'aberta' && ra.respostaGratis === false && (await resp(boa[0].id)).s === 409);
  const f = await req('/api/capsula', cap); queimar(f.ref, 7000); await req('/api/capsula/' + f.id);
  caso('carta ainda lacrada, inexistente ou id estranho não dão resposta grátis', (await resp(f.id)).s === 409 && (await resp('0'.repeat(32))).s === 409 && (await resp("' OR 1=1")).s === 409 && !('respostaGratis' in await req('/api/capsula/' + f.id)));
}
let k = await req('/api/capsula', cap);
caso('carta criada, 2 anos começados: 7.000 GRAO', k.s === 200 && k.preco === 7000 && K.lerCartao(`#${k.id}.${chave}`).id === k.id, k);
let cv = await req('/api/capsula/' + k.id);
caso('espera o pagamento e não entrega a carta', cv.situacao === 'esperando-pagamento' && !cv.corpo && cv.ref === k.ref);
queimar(k.ref, 6999);
caso('pagou a menos: continua esperando', (await req('/api/capsula/' + k.id)).pago === 6999);
queimar(k.ref, 1);
cv = await req('/api/capsula/' + k.id);
caso('completou: lacrada, e nem com o link dá para ler', cv.situacao === 'lacrada' && !('corpo' in cv));
caso('com o cartão dá para ver o envelope', (await K.abrir(chave, 'capa', cv.capa)).para === 'Ana');
caso('sem a chave certa não abre', await K.abrir(K.novaChave(), 'capa', cv.capa).then(() => false, () => true));
// com a aspa: três letras soltas aparecem por acaso no texto cifrado
caso('no banco não há nada legível', !JSON.stringify(db.prepare('SELECT * FROM capsulas').all()).match(/Ana\\?"|Vó|Olá/) && db.prepare('SELECT quem FROM capsulas WHERE id = ?').get(k.id).quem === null);
andar(cv.abreEm - agora() - 60);
caso('um minuto antes, nada', !('corpo' in await req('/api/capsula/' + k.id)));
andar(70);
cv = await req('/api/capsula/' + k.id);
caso('no dia abre e o texto é o mesmo', cv.situacao === 'aberta' && (await K.abrir(chave, 'corpo', cv.corpo)).texto === carta.texto);
caso('capa não passa por corpo', await K.abrir(chave, 'corpo', cv.capa).then(() => false, () => true));
caso('carta que não existe', (await req('/api/capsula/' + '0'.repeat(32))).s === 404);
const velha = await req('/api/capsula', { ...cap, data: dia(30) }), pagaTarde = await req('/api/capsula', { ...cap, data: dia(30) });
caso('até 1 ano: 6.000 GRAO', velha.preco === 6000);
queimar(pagaTarde.ref, 6000); andar(8 * 86400);
await req('/api/capsula', { ...cap, data: dia(30) });
caso('sem pagamento some em 7 dias; paga e não consultada fica', (await req('/api/capsula/' + velha.id)).s === 404 && (await req('/api/capsula/' + pagaTarde.id)).situacao === 'lacrada');
{ // cartas ganhas minerando
  const { idDe } = await import('../servidor/src/db.js'), inicio = Number(process.env.INICIO), m0 = Math.ceil((Math.floor((agora() - 3 * 3600) / 86400) * 86400 + 3 * 3600 - inicio) / 60);
  let num = db.prepare('SELECT MAX(numero) n FROM blocos').get().n, min = m0 - 5;
  const minerar = (x, n) => { for (let i = 0; i < n; i++) { db.prepare('INSERT INTO blocos (numero, minuto, recompensa, peso_total, mineradores, fechado_em) VALUES (?, ?, 1, 1, 1, ?)').run(++num, min, inicio + min * 60); db.prepare('INSERT INTO trab (bloco, cid, peso) VALUES (?, ?, 1)').run(num, idDe(x.address.toLowerCase())); min++; } };
  const W = privateKeyToAccount('0x' + '11'.repeat(32)), D = privateKeyToAccount('0x' + '44'.repeat(32)), E = privateKeyToAccount('0x' + '55'.repeat(32)), ver = async (cod) => (await req('/api/capsula', null, cod)).minerando;
  const w = await entrar(W), carta1 = { ...cap, data: dia(30), ganha: true };
  caso('minerando: sem entrar não vale', (await req('/api/capsula', carta1)).s === 401 && (await req('/api/capsula')).minerando === null);
  minerar(W, 14); // 5 de ontem e 9 de hoje
  caso('minerando: só contam os blocos de hoje; com 9, ainda não', (await ver(w)).blocos === 9 && (await ver(w)).tem === 0 && (await req('/api/capsula', carta1, w)).s === 409);
  minerar(W, 1); const junto = await Promise.all(Array.from({ length: 5 }, () => req('/api/capsula', carta1, w)));
  caso('minerando: no décimo bloco ganha uma, na hora, e só uma', junto.filter((x) => x.s === 200 && x.preco === 0).length === 1 && junto.filter((x) => x.s === 409).length === 4, junto);
  const feita = junto.find((x) => x.s === 200); caso('minerando: a carta nasce lacrada', (await req('/api/capsula/' + feita.id)).situacao === 'lacrada');
  caso('minerando: data ruim não gasta', (minerar(W, 10), await req('/api/capsula', { ...carta1, data: dia(-1) }, w)).s === 400 && (await ver(w)).tem === 1);
  minerar(W, 60); const mais = []; for (let i = 0; i < 4; i++) mais.push((await req('/api/capsula', carta1, w)).s);
  caso('minerando: no máximo 3 por dia', mais.join() === '200,200,409,409' && (await ver(w)).usadas === 3, mais);
  minerar(D, 10); const [d, e] = [await entrar(D), await entrar(E)];
  const de = await Promise.all([req('/api/capsula', carta1, d), req('/api/capsula', carta1, e)]);
  caso('minerando: a carteira de destino usa as mesmas cartas, sem dobrar', de.filter((x) => x.s === 200).length === 1, de);
  andar(86400); caso('minerando: no dia seguinte recomeça do zero', (await ver(w)).blocos === 0 && (await ver(w)).usadas === 0 && (await ver(w)).tem === 0);
}
const cheio = []; for (let i = 0; i < 11; i++) cheio.push((await req('/api/capsula', { ...cap, data: dia(30) })).s);
caso('limite de 10 sem pagar por conexão', cheio.at(-1) === 429 && cheio[0] === 200, cheio);
const men = db.prepare('SELECT COUNT(*) n FROM mensagens').get().n;
caso('nenhuma dessas queimas virou mensagem recusada', men === 0, men);
console.log(`fazenda e cápsula, API: ${ok} casos ok`);
