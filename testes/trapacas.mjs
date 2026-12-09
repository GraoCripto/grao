// Tenta trapacear o servidor de conferência de todos os jeitos que imaginamos.
import { criarHasher, hexParaBytes } from '../comum/hasher.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
import assert from 'node:assert/strict';
import { zerosDaShare } from '../comum/trabalho.js';

const API = process.env.API || 'http://127.0.0.1:3040';
const A = '0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc';
const B = '0x90f79bf6eb2c4f870365e965577e8a68e9d43e0e';
const post = (p, b) => fetch(API + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
const est = await fetch(API + '/api/estado?conta=' + A).then((r) => r.json());
const t = est.t; // fase 4: a dificuldade é dada pelo servidor (endereço sem histórico: o mínimo)
assert.ok(Number.isInteger(t) && t >= est.dificMin, '/api/estado?conta= deveria trazer o t do endereço');
const { achados } = criarHasher(hexParaBytes(est.desafio), hexParaBytes(A)).buscar(0, 7, 4_000_000, t);
assert.ok(achados.length >= 2, 'precisa de shares válidas para o teste');
const [n1, n2] = achados.map(String);
let ok = 0;
const caso = (nome, cond) => { assert.ok(cond, nome); console.log('ok  ', nome); ok++; };

let r = await post('/api/shares', { conta: A, minuto: est.minuto, t, nonces: [n1] });
caso('share válida é aceita', r.aceitos === 1);
r = await post('/api/shares', { conta: A, minuto: est.minuto, t, nonces: [n1] });
caso('mesma share de novo é recusada (replay)', r.aceitos === 0 && r.recusados === 1);
r = await post('/api/shares', { conta: B, minuto: est.minuto, t, nonces: [n2] });
caso('share de A usada por B é recusada (o endereço entra no hash)', r.aceitos === 0);
// o `t` declarado é ignorado: a share vale pelo `t` do servidor, nunca mais
const tB = (await fetch(API + '/api/estado?conta=' + B).then((x) => x.json())).t;
const [nb] = criarHasher(hexParaBytes(est.desafio), hexParaBytes(B)).buscar(0, 9, 4_000_000, tB).achados.map(String);
r = await post('/api/shares', { conta: B, minuto: est.minuto, t: 40, nonces: [nb] });
caso('declarar dificuldade maior não aumenta o valor (vale o t do servidor)', r.aceitos === 1 && r.tTravado === tB && r.pesoNoMinuto === 2 ** (tB - est.dificMin));
r = await post('/api/shares', { conta: A, minuto: est.minuto, t: 40, nonces: [n2] });
caso('trocar o t no meio do minuto não aumenta o valor da share', r.aceitos === 1 && r.tTravado === t && r.pesoNoMinuto === 2 * 2 ** (t - est.dificMin));
const de2 = await fetch(API + '/api/estado?conta=' + A).then((x) => x.json());
caso('o t do endereço é o mesmo durante todo o minuto', de2.minuto !== est.minuto || de2.t === t);
r = await post('/api/shares', { conta: A, minuto: est.minuto, t, nonces: ['123', '456', '789'] });
caso('nonces sem trabalho são recusados', r.aceitos === 0 && r.recusados === 3);
r = await post('/api/shares', { conta: A, minuto: est.minuto - 3, t, nonces: [n2] });
caso('minuto antigo é recusado', r.status === 400 && /encerrado/.test(r.erro));
r = await post('/api/shares', { conta: A, minuto: est.minuto + 1, t, nonces: [n2] });
caso('minuto futuro é recusado', r.status === 400);
// share fraca (menos zeros que o t do servidor) declarada com t baixo: recusada
const fraca = criarHasher(hexParaBytes(est.desafio), hexParaBytes(A)).buscar(0, 5, 400_000, est.dificMin - 6).achados.map(String)
  .find((n) => zerosDaShare(est.desafio, A, n) < t);
r = await post('/api/shares', { conta: A, minuto: est.minuto, t: est.dificMin - 6, nonces: [fraca] });
caso('share abaixo do t do servidor é recusada, mesmo declarando t baixo', r.aceitos === 0 && r.recusados === 1);
r = await post('/api/shares', { conta: 'abc', minuto: est.minuto, t, nonces: [n2] });
caso('conta inválida é recusada', r.status === 400);
r = await post('/api/shares', { conta: A, minuto: est.minuto, t, nonces: Array(65).fill('1') });
caso('lote grande demais é recusado', r.status === 400);
r = await post('/api/shares', { conta: A, minuto: est.minuto, t, nonces: ['-1', '18446744073709551616', 'xyz'] });
caso('nonces fora da faixa são recusados', r.aceitos === 0);
r = await fetch(API + '/api/shares', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'x'.repeat(20000) }).then((x) => x.status);
caso('corpo gigante é recusado (413)', r === 413);

// vincular: só quem tem a chave da conta consegue
const intruso = privateKeyToAccount('0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6');
const msg = `Grão: enviar o GRAO minerado por ${A} para ${intruso.address.toLowerCase()}`;
r = await post('/api/vincular', { conta: A, destino: intruso.address, assinatura: await intruso.signMessage({ message: msg }) });
caso('roubar o GRAO de outra conta pelo vínculo é recusado', r.status === 403);
r = await post('/api/vincular', { conta: A, destino: intruso.address, assinatura: '0x1234' });
caso('assinatura lixo é recusada', r.status === 403);

console.log(`\n${ok} tentativas de trapaça barradas`);
