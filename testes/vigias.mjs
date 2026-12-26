// Os dois vigias contra um contrato local (anvil), um site de mentira e um ntfy de mentira.
// Ver testes/rodar-vigias.sh
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createPublicClient, createWalletClient, http as rpc, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { foundry } from 'viem/chains';
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { emissaoAte } from '../comum/curva.js';

const RPC = process.env.RPC_URL, D = '/tmp/v'; fs.mkdirSync(D + '/reg', { recursive: true });
const [dono, guardiao, publicador, ladrao] = ['ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', '59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d', '5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a', '7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6'].map((k) => privateKeyToAccount('0x' + k));
const transport = rpc(RPC, { retryCount: 20, retryDelay: 200 }), leitor = createPublicClient({ chain: foundry, transport }), de = (account) => createWalletClient({ chain: foundry, transport, account });
await leitor.getChainId();
const art = JSON.parse(fs.readFileSync('contrato/out/Grao.sol/Grao.json', 'utf8')), INICIO = Math.floor(Date.now() / 60000) * 60 - 7200;
const minerada = async (hash) => { const r = await leitor.waitForTransactionReceipt({ hash }); assert.equal(r.status, 'success'); return r; };
const C = (await minerada(await de(dono).deployContract({ abi: art.abi, bytecode: art.bytecode.object, args: [dono.address, publicador.address, guardiao.address, BigInt(INICIO), 30000n] }))).contractAddress;
const abi = parseAbi(['function publicador() view returns (address)', 'function guardiao() view returns (address)', 'function dono() view returns (address)']);
console.log('contrato', await Promise.all(['dono', 'publicador', 'guardiao'].map((f) => leitor.readContract({ address: C, abi, functionName: f }))));
const mandar = async (quem, functionName, args = []) => minerada(await de(quem).writeContract({ address: C, abi: art.abi, functionName, args }));
const agora = () => Math.floor(Date.now() / 1000);

// ---- site e ntfy de mentira
const site = { estado: { contrato: C, blocos: 50, inicio: INICIO }, reg: {}, vigia: () => ({ em: agora(), cancelaSozinho: true }), js: 'console.log(1)', v: 'a1', fora: false }, ntfy = { codigo: 200, lista: [] };
http.createServer((q, r) => {
  const p = q.url.split('?')[0], j = (x) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(x)); };
  if (p === '/ntfy') { r.statusCode = ntfy.codigo; let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { if (ntfy.codigo === 200) { const t = q.headers.title; ntfy.lista.push({ titulo: t.startsWith('=?') ? Buffer.from(t.slice(10, -2), 'base64').toString() : t, texto: b, prioridade: q.headers.priority }); } r.end(); }); return; }
  if (p === '/fora.json') return j({ em: site.foraEm });
  if (site.fora) { r.statusCode = 502; return r.end(); }
  if (p === '/api/estado') return j(site.estado);
  const m = p.match(/^\/api\/registros\/(\d+)\.json$/);
  if (m && site.reg[m[1]]) return j(site.reg[m[1]]);
  if (p === '/vigia.json' && site.vigia) return j(site.vigia());
  if (p.startsWith('/api/conferir')) return j([]);
  if (p === '/' || p === '/carteira') { r.setHeader('content-type', 'text/html'); return r.end(`<a href="/carteira">x</a><script src="/js/base.js?v=${site.v}"></script>`); }
  if (p === '/js/base.js') { r.setHeader('content-type', 'application/javascript'); return r.end(site.js); }
  r.statusCode = 404; r.end();
}).listen(3199, '127.0.0.1');
const B = 'http://127.0.0.1:3199', E = D + '/dados/estado.json';
const rodar = (arq, env) => new Promise((ok) => { const f = spawn('node', [arq], { env: { ...process.env, ...env } }); let s = ''; f.stdout.on('data', (d) => { s += d; }); f.stderr.on('data', (d) => { s += d; }); f.on('close', (codigo) => { const avisos = ntfy.lista.splice(0); ok({ codigo, s, avisos, titulos: avisos.map((a) => a.titulo.replace(/^.*?: /, '')).join(' | ') }); }); });
const fora = (mais = {}) => rodar('vigia-fora/pronto/vigia-fora.mjs', { SITE: B, RPC, NTFY_TOPICO: B + '/ntfy', PASTA_DADOS: D + '/dados', PASTA_CACHE: D + '/cache', PAUSA_MS: '20', ESPERA_SITE_MS: '20', COMPLETA_A_CADA_S: '999999999999', REFERENCIA: JSON.stringify({ contrato: C, desdeBloco: 0 }), ESPERADOS: JSON.stringify({ dono: dono.address, publicador: publicador.address, guardiao: guardiao.address }), ...mais });
const mexer = (f) => { const e = JSON.parse(fs.readFileSync(E, 'utf8')); f(e); fs.writeFileSync(E, JSON.stringify(e)); };
let n = 0;
const caso = (nome, r, codigo, titulos) => { assert.ok(r.codigo === codigo && (titulos instanceof RegExp ? titulos.test(r.titulos) : r.titulos === titulos), `${nome}: código ${r.codigo}, avisos "${r.titulos}"\n${r.s}`); console.log('ok  ', nome); n++; };
const lista = (blocos, saldos, tx) => { const raiz = StandardMerkleTree.of(saldos, ['address', 'uint256']).root; return { formato: 'grao-registro-v2', blocos, distribuido: saldos.reduce((s, [, v]) => s + BigInt(v), 0n).toString(), raiz, hashBloco: '0x' + '22'.repeat(32), saldos, tx }; };
const propor = async (r) => { const x = await mandar(publicador, 'publicar', [BigInt(r.blocos), BigInt(r.distribuido), r.raiz, r.hashBloco, '0x']); r.tx = x.transactionHash; return r; };

// ---- vigia de fora
fs.mkdirSync(D + '/dados', { recursive: true });
site.reg[1] = await propor(lista(10, [[dono.address.toLowerCase(), (emissaoAte(10) / 2n).toString()]]));
caso('primeira vez, tudo certo: avisa que ligou', await fora(), 0, 'ligado');
caso('segunda vez: silêncio', await fora(), 0, '');
site.v = 'b2'; caso('site publicado sem mudar nada (só a versão): silêncio', await fora(), 0, '');
site.js = 'roubar()'; { const r = await fora(); caso('JavaScript do site trocado: avisa', r, 0, 'o site mudou'); assert.match(r.avisos[0].texto, /1 arquivo.*\/js\/base\.js/); }
caso('depois de avisar uma vez, não repete', await fora(), 0, '');
const certo = site.reg[1]; site.reg[1] = { ...certo, saldos: [[ladrao.address.toLowerCase(), certo.saldos[0][1]]] };
{ const r = await fora(); caso('site mostra saldos que não são os do contrato', r, 1, 'REGISTRO 1 NÃO BATE'); assert.match(r.avisos[0].texto, /não formam a raiz.*cancelarDesde, número 1/s); }
caso('o mesmo problema não vira aviso a cada 15 min, mas a execução continua com erro', await fora(), 1, '');
site.reg[1] = certo; caso('problema resolvido: volta ao normal', await fora(), 0, '');
delete site.reg[1]; caso('lista ainda não apareceu: espera', await fora(), 0, '');
mexer((e) => { for (const k in e.vistos) e.vistos[k] -= 1300; }); caso('lista não apareceu em 20 min', await fora(), 1, 'registro 1 sem lista pública');
site.reg[1] = certo; await fora();
await mandar(publicador, 'publicar', [12n, BigInt(certo.distribuido), '0x' + 'ab'.repeat(32), '0x' + 'cd'.repeat(32), '0x']); site.reg[2] = { ...lista(12, [[dono.address.toLowerCase(), certo.saldos[0][1]]]), distribuido: certo.distribuido };
caso('registro falso com a chave do publicador', await fora(), 1, 'REGISTRO 2 NÃO BATE');
await mandar(guardiao, 'cancelarDesde', [2n]); delete site.reg[2]; caso('registro cancelado: avisa', await fora(), 1, 'registro cancelado');
caso('depois do cancelamento: normal', await fora(), 0, '');
site.vigia = () => ({ em: agora() - 1500, cancelaSozinho: true }); caso('vigia de dentro parado há 25 min', await fora(), 1, 'o vigia de dentro parou');
site.vigia = null; mexer((e) => { e.avisos = {}; }); caso('sinal do vigia de dentro sumiu', await fora(), 1, 'o vigia de dentro parou');
site.vigia = () => ({ em: agora(), cancelaSozinho: false }); caso('vigia de dentro sem poder cancelar', await fora(), 0, 'o vigia de dentro não consegue cancelar');
site.vigia = () => ({ em: agora(), cancelaSozinho: true });
ntfy.codigo = 500; site.js = 'outra()'; caso('ntfy recusou: a execução dá erro (o GitHub manda e-mail)', await fora(), 1, '');
ntfy.codigo = 200; caso('na vez seguinte o aviso chega', await fora(), 0, 'o site mudou');
mexer((e) => { e.blocosEm -= 8000; }); caso('nenhum bloco há mais de 2 h', await fora(), 0, 'nenhum bloco novo');
site.estado.blocos = 51; mexer((e) => { e.ultimaProposta -= 12000; }); { const p = await fora(); assert.equal(p.titulos, ''); console.log('ok   blocos voltaram: silêncio'); n++; }
site.fora = true; caso('site fora do ar', await fora(), 0, /servidor sem responder/); { const r = await fora(); assert.ok(!/site mudou/.test(r.titulos + r.s)); } caso('fora do ar por 3 vezes: diz o que não consegue conferir', await fora(), 0, 'não consigo conferir: contrato | não consigo conferir: site'); site.fora = false;
caso('site voltou', await fora(), 0, '');
caso('a conferência completa acha problema (blocos escondidos)', await fora({ COMPLETA_A_CADA_S: '0' }), 1, 'A CONFERÊNCIA ACHOU PROBLEMA');
await mandar(dono, 'trocarDono', [ladrao.address]); caso('troca de dono proposta', await fora(), 1, 'TROCA DE DONO PROPOSTA'); await mandar(dono, 'trocarDono', ['0x' + '0'.repeat(40)]).catch(() => {});
await mandar(dono, 'trocarPublicador', [ladrao.address]); { const r = await fora(); assert.match(r.titulos, /PUBLICADOR MUDOU/); console.log('ok   publicador trocado'); n++; } await mandar(dono, 'trocarPublicador', [publicador.address]);
await mandar(guardiao, 'suspenderPublicador'); { const r = await fora(); assert.match(r.titulos, /publicador suspenso/); console.log('ok   publicador suspenso'); n++; } await mandar(dono, 'trocarPublicador', [publicador.address]);

// ---- vigia de dentro
fs.writeFileSync(D + '/g.key', '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d'); fs.writeFileSync(D + '/reg/1.json', JSON.stringify({ ...certo, registro: 1 }));
const dentro = (mais = {}) => rodar('vigia/vigia.mjs', { RPC, CONTRATO: C, DONO_ESPERADO: dono.address, PUBLICADOR_ESPERADO: publicador.address, GUARDIAO_ESPERADO: guardiao.address, API: B, NTFY: B + '/ntfy', REGISTROS: D + '/reg', ESTADO: D + '/e.json', UMA_VEZ: '1', CHAVE_GUARDIAO: D + '/g.key', BATIDA: D + '/vigia.json', FORA_URL: B + '/fora.json', ...mais });
site.foraEm = agora();
await mandar(publicador, 'publicar', [13n, BigInt(certo.distribuido), '0x' + 'ef'.repeat(32), '0x' + 'cd'.repeat(32), '0x']); fs.writeFileSync(D + '/reg/2.json', JSON.stringify({ ...lista(13, [[dono.address.toLowerCase(), '5']]) }));
await leitor.request({ method: 'anvil_mine', params: ['0x64'] }); // o registro falso já é antigo quando o vigia liga
{ const r = await dentro(); assert.match(r.titulos, /registro falso CANCELADO pelo vigia/, r.s); console.log('ok   ligado sem estado: acha o registro falso que já esperava e cancela'); n++; }
{ const b = JSON.parse(fs.readFileSync(D + '/vigia.json', 'utf8')); assert.ok(agora() - b.em < 10 && b.cancelaSozinho); console.log('ok   grava o sinal de vida'); n++; }
site.foraEm = agora() - 4 * 3600; const zerar = () => { const e = JSON.parse(fs.readFileSync(D + '/e.json', 'utf8')); e.foraVistoEm = 0; fs.writeFileSync(D + '/e.json', JSON.stringify(e)); };
zerar(); ntfy.codigo = 500; { const r = await dentro(); assert.match(r.s, /ntfy falhou: HTTP 500/); } ntfy.codigo = 200; zerar();
{ const r = await dentro(); assert.match(r.titulos, /vigia de fora parado/, r.s); console.log('ok   vigia de fora parado: avisa; com o ntfy recusando, tenta de novo até chegar'); n++; }
site.foraEm = agora(); zerar(); { const r = await dentro(); assert.doesNotMatch(r.titulos, /vigia de fora/); console.log('ok   vigia de fora voltou: silêncio'); n++; }
console.log(`\n${n} casos ok ✓`); process.exit(0);
