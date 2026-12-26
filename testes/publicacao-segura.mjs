// Publicação segura (auditoria M2 e item 10, fase 2): falhas no meio da publicação nunca geram
// registro duplicado nem perdem registro; banco atrás da rede e folha que diminui são barrados;
// saque durante a troca de raiz e saques simultâneos nunca pagam duas vezes.
// Roda só contra um anvil local, com contrato e banco novos: ver testes/rodar-publicacao-segura.sh
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

// "RPC que perde a resposta": a transação chega à rede, mas o servidor não recebe o hash
const fetchReal = globalThis.fetch;
const falha = { perderRespostaDoEnvio: false, rpcFora: false };
globalThis.fetch = async (url, op) => {
  if (falha.rpcFora) throw new TypeError('fetch failed (RPC fora do ar, simulado)');
  const r = await fetchReal(url, op);
  if (falha.perderRespostaDoEnvio && String(op?.body).includes('eth_sendRawTransaction')) {
    falha.perderRespostaDoEnvio = false;
    throw new TypeError('fetch failed (resposta perdida, simulado)');
  }
  return r;
};

const { createPublicClient, createWalletClient, http, parseAbi, parseAbiItem } = await import('../servidor/node_modules/viem/_esm/index.js');
const { privateKeyToAccount } = await import('../servidor/node_modules/viem/_esm/accounts/index.js');
const { foundry } = await import('../servidor/node_modules/viem/_esm/chains/index.js');
const { db, idDe } = await import('../servidor/src/db.js');
const { recompensaDoBloco } = await import('../comum/curva.js');
const { preencherHashes } = await import('../servidor/src/minerio.js');
const pub = await import('../servidor/src/publicacao.js');

const RPC = process.env.RPC_URL, C = process.env.CONTRATO;
const PUBLICADOR = privateKeyToAccount(process.env.CHAVE_PUBLICADOR).address;
const abi = parseAbi([
  'function sacar(address conta, uint256 total, bytes32[] prova)',
  'function sacado(address) view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
  'function epoca() view returns (uint64)',
  'function raiz() view returns (bytes32)',
  'function registroEmVigor() view returns (uint64 epoca_, uint64 blocos_, uint256 distribuido_, bytes32 raiz_, bytes32 hashBloco_)',
  'function publicar(uint64 blocos_, uint256 distribuido_, bytes32 raiz_, bytes32 hashBloco_, bytes assinatura)',
  'function cancelar()',
  'function cancelarDesde(uint64 n)',
  'function fila() view returns (uint64 emVigor, uint64 ultima)',
  'error ProvaInvalida()',
  'error NadaASacar()',
]);
const leitor = createPublicClient({ chain: foundry, transport: http(RPC) });
const pagador = createWalletClient({ chain: foundry, transport: http(RPC), account: privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d') });
const ler = (f, ...args) => leitor.readContract({ address: C, abi, functionName: f, args });
const anvil = (method, params = []) => leitor.request({ method, params });
const pararMineracao = async () => { await anvil('evm_setIntervalMining', [0]); await anvil('evm_setAutomine', [false]); };
const voltarMineracao = () => anvil('evm_setIntervalMining', [1]);
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const nonceDoPublicador = () => leitor.getTransactionCount({ address: PUBLICADOR, blockTag: 'pending' });
const epocaBanco = () => db.prepare('SELECT COALESCE(MAX(numero), 0) n FROM epocas').get().n;
const pendente = () => db.prepare('SELECT * FROM publicacao_pendente').get();
async function esperar(cond, ms = 60_000, nome = 'condição') {
  const ate = Date.now() + ms;
  for (;;) { const v = await cond(); if (v) return v; if (Date.now() > ate) throw new Error('tempo esgotado: ' + nome); await dormir(500); }
}
// contrato versão 4: o registro proposto entra na fila e só vale depois da espera (10 s neste teste)
const emVigor = async () => Number((await ler('registroEmVigor'))[0]);
async function valer(n) {
  await esperar(async () => (await emVigor()) >= n, 60_000, 'registro ' + n + ' valer');
  await pub.acompanharRegistros();
  assert.equal(db.prepare('SELECT valeu FROM epocas WHERE numero = ?').get(n)?.valeu, 1, `registro ${n} marcado como em vigor`);
}
const guardiao = pagador; // conta 1 do anvil: o guardião do contrato de teste
let ok = 0;
const caso = (nome) => { console.log('ok  ', nome); ok++; };

// blocos sintéticos
let ultimo = 0;
const insBloco = db.prepare('INSERT INTO blocos (numero, minuto, recompensa, peso_total, mineradores, fechado_em) VALUES (?, ?, ?, ?, ?, ?)');
const insTrab = db.prepare('INSERT INTO trab (bloco, cid, peso) VALUES (?, ?, ?)');
const insConta = db.prepare(`INSERT INTO contas (conta, total, blocos, primeiro_bloco, ultimo_bloco) VALUES (?, ?, 1, ?, ?)
  ON CONFLICT(conta) DO UPDATE SET total = excluded.total, blocos = blocos + 1, ultimo_bloco = excluded.ultimo_bloco`);
function minerar(pesos) {
  db.transaction(() => {
    const n = ++ultimo, rec = recompensaDoBloco(n);
    const total = Object.values(pesos).reduce((a, b) => a + b, 0);
    for (const [conta, peso] of Object.entries(pesos)) {
      insTrab.run(n, idDe(conta), peso);
      const antes = BigInt(db.prepare('SELECT total FROM contas WHERE conta = ?').get(conta)?.total || '0');
      insConta.run(conta, (antes + (rec * BigInt(peso)) / BigInt(total)).toString(), n, n);
    }
    insBloco.run(n, n - 1, rec.toString(), total, Object.keys(pesos).length, Number(process.env.INICIO) + n * 60);
    db.prepare("INSERT INTO estado (chave, valor) VALUES ('ultimo_bloco', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor").run(String(n));
  })();
  preencherHashes();
}
const A = '0x1000000000000000000000000000000000000001', B = '0x2000000000000000000000000000000000000002';

// 1) registro normal, com confirmações
minerar({ [A]: 1, [B]: 1 });
assert.equal(await pub.publicarEpoca(), 1);
assert.equal(await emVigor(), 0, 'proposto, ainda não vale');
assert.equal((await pub.prova(A.toLowerCase())), null, 'sem registro em vigor, sem prova');
assert.equal(await pub.publicarEpoca(), null, 'sem nada novo, não propõe outro (mesmo com a fila livre)');
await valer(1); assert.equal(pendente(), undefined);
assert.equal((await pub.prova(A.toLowerCase())).epoca, 1);
caso('registro normal: proposto, confirmado, só vale depois da espera e só então dá prova de saque');

// 2) recibo atrasado: a rede parou; o servidor desiste de esperar, a pendente fica e NADA é reenviado
await pararMineracao();
minerar({ [A]: 2, [B]: 1 });
let nonce = await nonceDoPublicador();
assert.equal(await pub.publicarEpoca(), null);
assert.ok(pendente()?.tx, 'a pendente deveria ter o hash');
assert.equal(await nonceDoPublicador(), nonce + 1);
assert.equal(await pub.publicarEpoca(), null, 'com pendente, não monta outro registro');
assert.equal(await pub.cuidarDaPendente(), null);
assert.equal(await nonceDoPublicador(), nonce + 1, 'saiu uma segunda transação');
caso('recibo atrasado: fica pendente e nenhuma transação nova sai');
await voltarMineracao();
assert.equal(await esperar(() => pub.cuidarDaPendente(), 30_000, 'pendente 2'), 2);
await valer(2); assert.equal(epocaBanco(), 2); assert.equal(pendente(), undefined);
caso('quando a rede volta, a pendente vira o registro 2 (o mesmo, sem duplicar)');

// 3) servidor morto (kill -9) logo depois de enviar, e outro processo assume
await pararMineracao();
minerar({ [A]: 1, [B]: 3 });
const filho = spawn('node', ['--input-type=module', '-e', "await (await import('./servidor/src/publicacao.js')).publicarEpoca(); setInterval(() => {}, 1e6);"], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
let saida = '';
filho.stdout.on('data', (d) => { saida += d; }); filho.stderr.on('data', (d) => { saida += d; });
await esperar(() => /registro enviado/.test(saida), 60_000, 'filho enviar');
filho.kill('SIGKILL');
assert.ok(pendente()?.tx, 'o processo morto deixou a pendente com hash');
await voltarMineracao();
assert.equal(await esperar(() => pub.cuidarDaPendente(), 30_000, 'pendente 3'), 3);
await valer(3); assert.equal(epocaBanco(), 3);
caso('servidor morto no meio: o processo novo acha a transação e grava o registro 3');

// 4) a resposta do envio se perde (a transação entrou, o servidor não tem o hash)
minerar({ [A]: 1, [B]: 1 });
falha.perderRespostaDoEnvio = true;
await assert.rejects(pub.publicarEpoca(), /resposta perdida/);
assert.equal(pendente()?.tx, null, 'pendente sem hash');
assert.equal(await esperar(() => pub.cuidarDaPendente(), 30_000, 'pendente 4'), 4);
await valer(4); assert.equal(epocaBanco(), 4);
assert.ok(db.prepare('SELECT tx FROM epocas WHERE numero = 4').get().tx.startsWith('0x'));
caso('resposta do envio perdida: o registro 4 é achado pelo evento na rede, com o hash certo');

// 5) a transação some (descartada da fila): depois do tempo de espera a pendente é descartada e o registro sai de novo
await pararMineracao();
minerar({ [A]: 5, [B]: 1 });
assert.equal(await pub.publicarEpoca(), null);
const perdida = pendente().tx;
// o anvil às vezes não tira a transação na primeira vez: confirma que ela sumiu antes de seguir
for (let i = 0; ; i++) {
  await anvil('anvil_dropTransaction', [perdida]).catch(() => null);
  if (!(await anvil('eth_getTransactionByHash', [perdida])) && Number((await anvil('txpool_status')).pending) === 0) break;
  assert.ok(i < 20, 'o anvil não descartou a transação'); await dormir(250);
}
await voltarMineracao();
assert.equal(await pub.cuidarDaPendente(), null, 'antes do tempo de espera, continua esperando');
await dormir(Number(process.env.ESPERA_PENDENTE_S) * 1000 + 1000);
assert.equal(await pub.cuidarDaPendente(), null); // descarta
assert.equal(pendente(), undefined);
assert.equal(await pub.publicarEpoca(), 5);
await valer(5);
caso('transação descartada pela rede: a pendente é descartada depois da espera e o registro 5 sai uma vez só');

// 6) RPC fora do ar: nada é enviado nem gravado
minerar({ [A]: 1, [B]: 1 });
nonce = await nonceDoPublicador();
falha.rpcFora = true;
await assert.rejects(pub.publicarEpoca());
falha.rpcFora = false;
assert.equal(pendente(), undefined); assert.equal(epocaBanco(), 5); assert.equal(await nonceDoPublicador(), nonce);
caso('RPC fora do ar: nenhuma transação, nenhuma pendente, banco no mesmo registro');

// 7) banco atrás da rede (backup antigo restaurado): publicação suspensa
const ultimaLinha = db.prepare('SELECT * FROM epocas WHERE numero = 5').get();
db.prepare('DELETE FROM epocas WHERE numero = 5').run();
await assert.rejects(pub.publicarEpoca(), /diferente da rede/);
assert.equal(await nonceDoPublicador(), nonce);
db.prepare('INSERT INTO epocas (numero, blocos, distribuido, raiz, arvore, tx, criada_em, hash_bloco) VALUES (@numero, @blocos, @distribuido, @raiz, @arvore, @tx, @criada_em, @hash_bloco)').run(ultimaLinha);
caso('banco atrás da rede: publicação suspensa, nada enviado');

// 8) folha que diminuiria: publicação cancelada antes de simular
// (simula um bug no servidor: a folha de A no banco cai 1 GRAO e o que ele ganhou depois não é somado)
const fA = db.prepare('SELECT total FROM destinos WHERE destino = ?').get(A.toLowerCase()).total;
const atribA = db.prepare('SELECT atribuido FROM contas WHERE conta = ?').get(A.toLowerCase()).atribuido;
db.prepare('UPDATE destinos SET total = ? WHERE destino = ?').run((BigInt(fA) - 10n ** 18n).toString(), A.toLowerCase());
db.prepare('UPDATE contas SET atribuido = total WHERE conta = ?').run(A.toLowerCase());
await assert.rejects(pub.publicarEpoca(), /cairia/);
assert.equal(await nonceDoPublicador(), nonce);
db.prepare('UPDATE destinos SET total = ? WHERE destino = ?').run(fA, A.toLowerCase());
db.prepare('UPDATE contas SET atribuido = ? WHERE conta = ?').run(atribA, A.toLowerCase());
caso('folha que diminuiria: publicação cancelada, nada enviado');

// 9) saque durante a troca de raiz: a prova velha deixa de valer, a nova paga só o que falta
const provaVelha = (await pub.prova(B.toLowerCase()));
assert.equal(await pub.publicarEpoca(), 6);
// durante a espera a prova velha continua valendo (o registro 5 está em vigor)
await leitor.simulateContract({ address: C, abi, functionName: 'sacar', args: [B, BigInt(provaVelha.total), provaVelha.prova], account: pagador.account });
assert.equal((await pub.prova(B.toLowerCase())).epoca, 5, 'durante a espera a prova servida é a do registro em vigor');
await valer(6);
await assert.rejects(leitor.simulateContract({ address: C, abi, functionName: 'sacar', args: [B, BigInt(provaVelha.total), provaVelha.prova], account: pagador.account }), /ProvaInvalida/);
const provaNova = (await pub.prova(B.toLowerCase()));
let h = await pagador.writeContract({ address: C, abi, functionName: 'sacar', args: [B, BigInt(provaNova.total), provaNova.prova] });
assert.equal((await leitor.waitForTransactionReceipt({ hash: h })).status, 'success');
assert.equal(await ler('balanceOf', B), BigInt(provaNova.total));
caso('durante a espera a prova velha vale; depois que o registro novo vale ela é recusada e a nova paga o total uma vez');

// 10) dois saques ao mesmo tempo, no mesmo bloco: só um paga
minerar({ [A]: 1, [B]: 1 });
assert.equal(await pub.publicarEpoca(), 7);
await valer(7);
const pA = (await pub.prova(A.toLowerCase()));
await pararMineracao();
const h1 = await pagador.writeContract({ address: C, abi, functionName: 'sacar', args: [A, BigInt(pA.total), pA.prova], gas: 300_000n });
const h2 = await pagador.writeContract({ address: C, abi, functionName: 'sacar', args: [A, BigInt(pA.total), pA.prova], gas: 300_000n });
await anvil('evm_mine');
const [r1, r2] = await Promise.all([h1, h2].map((hash) => leitor.waitForTransactionReceipt({ hash })));
assert.equal(r1.blockNumber, r2.blockNumber, 'os dois saques deveriam cair no mesmo bloco');
assert.deepEqual([r1.status, r2.status].sort(), ['reverted', 'success']);
assert.equal(await ler('balanceOf', A), BigInt(pA.total));
await voltarMineracao();
caso('dois saques no mesmo bloco: um paga, o outro reverte; saldo = total uma vez');

// 11) ladrão com a chave do publicador propõe um registro dele: o servidor suspende, o guardião cancela,
//     e o servidor volta ao normal sozinho
const ladrao = createWalletClient({ chain: foundry, transport: http(RPC), account: privateKeyToAccount(process.env.CHAVE_PUBLICADOR) });
minerar({ [A]: 1, [B]: 1 });
h = await ladrao.writeContract({ address: C, abi, functionName: 'publicar', args: [BigInt(ultimo), BigInt(db.prepare('SELECT distribuido FROM epocas WHERE numero = 7').get().distribuido), '0x' + 'ab'.repeat(32), '0x' + 'cd'.repeat(32), '0x'] });
assert.equal((await leitor.waitForTransactionReceipt({ hash: h })).status, 'success');
nonce = await nonceDoPublicador();
await assert.rejects(pub.publicarEpoca(), /NÃO saiu deste servidor/);
assert.equal(await nonceDoPublicador(), nonce, 'nada enviado enquanto há proposta estranha');
h = await guardiao.writeContract({ address: C, abi, functionName: 'cancelar' });
assert.equal((await leitor.waitForTransactionReceipt({ hash: h })).status, 'success');
await dormir(11_000);
assert.equal(await emVigor(), 7, 'a proposta do ladrão nunca valeu');
assert.equal(await pub.publicarEpoca(), 8);
await valer(8);
caso('proposta do ladrão: servidor suspende sem enviar nada; guardião cancela; ela nunca vale; o servidor propõe o registro 8 normalmente');

// 12) o guardião cancela por engano um registro do próprio servidor: o servidor desfaz e propõe de novo
minerar({ [A]: 2, [B]: 1 });
assert.equal(await pub.publicarEpoca(), 9);
const raiz9 = db.prepare('SELECT raiz FROM epocas WHERE numero = 9').get().raiz;
const diario9 = db.prepare('SELECT COUNT(*) n FROM diario WHERE epoca = 9').get().n;
h = await guardiao.writeContract({ address: C, abi, functionName: 'cancelar' });
assert.equal((await leitor.waitForTransactionReceipt({ hash: h })).status, 'success');
await pub.acompanharRegistros();
assert.equal(epocaBanco(), 8, 'registro cancelado desfeito no banco');
assert.equal(db.prepare('SELECT COUNT(*) n FROM diario WHERE epoca IS NULL').get().n, diario9, 'o diário do registro cancelado voltou a ficar aberto');
assert.equal(await pub.publicarEpoca(), 9);
assert.equal(db.prepare('SELECT raiz FROM epocas WHERE numero = 9').get().raiz, raiz9, 'proposto de novo com os mesmos saldos');
await valer(9);
caso('registro do servidor cancelado por engano: desfeito no banco, proposto de novo com os mesmos saldos e passa a valer');

// 13) fila: dois registros nossos esperando ao mesmo tempo; cada um vale na sua hora
minerar({ [A]: 1, [B]: 1 });
assert.equal(await pub.publicarEpoca(), 10);
minerar({ [A]: 3, [B]: 1 });
assert.equal(await pub.publicarEpoca(), 11, 'com o 10 esperando, o 11 entra na fila');
let [fEv, fUlt] = await ler('fila');
assert.equal(Number(fUlt), 11);
assert.ok(Number(fEv) < 11, 'o 11 ainda não vale');
const lib = (await pub.liberacoes(A.toLowerCase()));
assert.deepEqual(lib.map((x) => x.registro), [10, 11], 'a carteira vê os dois registros esperando');
assert.ok(BigInt(lib[1].total) > BigInt(lib[0].total) && lib[0].validaEm <= lib[1].validaEm, 'o 11 libera mais, e depois do 10');
assert.equal((await pub.prova(A.toLowerCase())).epoca, 9, 'enquanto esperam, a prova é a do registro em vigor');
await valer(10);
assert.equal((await pub.prova(A.toLowerCase())).epoca, 10);
assert.equal(db.prepare('SELECT valeu FROM epocas WHERE numero = 11').get().valeu, 0, 'o 11 continua esperando');
await valer(11);
assert.equal((await pub.liberacoes(A.toLowerCase())).length, 0);
caso('fila: o 11 é proposto com o 10 esperando; o 10 vale na hora dele, depois o 11; a carteira mostra quando cada um libera');

// 14) ladrão no MEIO da fila: o nosso 12 espera, ele propõe o 13; o guardião cancela só do 13 em diante
minerar({ [A]: 1, [B]: 2 });
assert.equal(await pub.publicarEpoca(), 12);
const dist12 = db.prepare('SELECT distribuido, blocos FROM epocas WHERE numero = 12').get();
h = await ladrao.writeContract({ address: C, abi, functionName: 'publicar', args: [BigInt(dist12.blocos), BigInt(dist12.distribuido), '0x' + 'ee'.repeat(32), '0x' + 'cd'.repeat(32), '0x'] });
assert.equal((await leitor.waitForTransactionReceipt({ hash: h })).status, 'success');
minerar({ [A]: 1, [B]: 1 });
nonce = await nonceDoPublicador();
await assert.rejects(pub.publicarEpoca(), /registro 13.*NÃO saiu deste servidor/);
assert.equal(await nonceDoPublicador(), nonce, 'nada enviado com a proposta estranha na fila');
h = await guardiao.writeContract({ address: C, abi, functionName: 'cancelarDesde', args: [13n] });
assert.equal((await leitor.waitForTransactionReceipt({ hash: h })).status, 'success');
await pub.acompanharRegistros();
assert.equal(epocaBanco(), 12, 'o nosso 12 continua');
assert.equal(await pub.publicarEpoca(), 13, 'depois do cancelamento, o servidor propõe o 13 certo');
await valer(12); await valer(13);
caso('ladrão no meio da fila: o servidor suspende; o guardião cancela do 13 em diante; o nosso 12 vale e o 13 certo é proposto');

// 15) cancelar o primeiro de dois registros nossos derruba os dois; o servidor propõe tudo de novo de uma vez
minerar({ [A]: 2, [B]: 2 });
assert.equal(await pub.publicarEpoca(), 14);
minerar({ [A]: 1, [B]: 4 });
assert.equal(await pub.publicarEpoca(), 15);
const raiz15 = db.prepare('SELECT raiz FROM epocas WHERE numero = 15').get().raiz;
const abertos = db.prepare('SELECT COUNT(*) n FROM diario WHERE epoca IN (14, 15)').get().n;
h = await guardiao.writeContract({ address: C, abi, functionName: 'cancelarDesde', args: [14n] });
assert.equal((await leitor.waitForTransactionReceipt({ hash: h })).status, 'success');
await pub.acompanharRegistros();
assert.equal(epocaBanco(), 13, 'os dois desfeitos no banco');
assert.equal(db.prepare('SELECT COUNT(*) n FROM diario WHERE epoca IS NULL').get().n, abertos, 'o diário dos dois voltou a ficar aberto');
assert.equal(await pub.publicarEpoca(), 14);
assert.equal(db.prepare('SELECT raiz FROM epocas WHERE numero = 14').get().raiz, raiz15, 'o novo 14 tem os saldos do 15 cancelado (tudo junto)');
await valer(14);
caso('cancelar o 14 derruba o 14 e o 15; o servidor desfaz os dois e propõe um 14 com tudo, que vale');

// 16) conferência final: uma proposta não cancelada por registro do banco, raízes e transações iguais
const props = await leitor.getLogs({ address: C, event: parseAbiItem('event Proposto(uint64 indexed epoca, uint64 blocos, uint256 distribuido, bytes32 raiz, bytes32 hashBloco, uint64 validaEm)'), fromBlock: 0n });
const cancs = await leitor.getLogs({ address: C, event: parseAbiItem('event Cancelado(uint64 indexed epoca, bytes32 raiz, address por)'), fromBlock: 0n });
const valendo = props.filter((p) => !cancs.some((c) => c.args.epoca === p.args.epoca && c.args.raiz === p.args.raiz && c.blockNumber >= p.blockNumber));
const linhas = db.prepare('SELECT numero, raiz, tx FROM epocas ORDER BY numero').all();
assert.equal(valendo.length, linhas.length, `${valendo.length} propostas na rede para ${linhas.length} registros no banco`);
valendo.forEach((e, i) => { assert.equal(Number(e.args.epoca), linhas[i].numero); assert.equal(e.args.raiz, linhas[i].raiz); assert.equal(e.transactionHash, linhas[i].tx); });
assert.equal((await ler('registroEmVigor'))[3], linhas.at(-1).raiz);
caso(`${linhas.length} registros no banco = ${valendo.length} propostas não canceladas na rede (${cancs.length} canceladas), mesma raiz e mesma transação, nenhum duplicado`);

console.log(`\n${ok} casos ok ✓`);
process.exit(0);
