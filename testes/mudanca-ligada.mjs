// Identidade ligada a uma carteira DEPOIS de já ter saldo registrado: o saldo não sacado passa para
// a carteira ligada (em duas etapas) e nunca é pago duas vezes, nem quando a identidade saca
// "no meio" (com a prova antiga, antes da etapa 1 ser publicada).
// Roda contra um anvil local, com um banco novo:
//   docker run -d --name anvil-teste --network host ghcr.io/foundry-rs/foundry:stable "anvil --port 8547"
//   BANCO=/tmp/mudanca.db INICIO=<unix> SEGREDO=teste RPC_URL=http://127.0.0.1:8547 CHAIN_ID=31337 \
//   CHAVE_PUBLICADOR=0xac09… CONTRATO=<endereço> node testes/mudanca-ligada.mjs
// (o próprio script publica o contrato se CONTRATO não vier: veja testes/rodar-mudanca-ligada.sh)
import assert from 'node:assert/strict';
import { createPublicClient, createWalletClient, http, parseAbi, formatEther } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
import { foundry } from '../servidor/node_modules/viem/_esm/chains/index.js';

const { db, idDe } = await import('../servidor/src/db.js');
const { recompensaDoBloco } = await import('../comum/curva.js');
const { preencherHashes } = await import('../servidor/src/minerio.js');
const { publicarEpoca: publicarProposta, prova, acompanharRegistros } = await import('../servidor/src/publicacao.js');

const RPC = process.env.RPC_URL;
const abi = parseAbi([
  'function sacar(address conta, uint256 total, bytes32[] prova)',
  'function sacado(address) view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function distribuido() view returns (uint256)',
  'function registroEmVigor() view returns (uint64, uint64, uint256, bytes32, bytes32)',
]);
const C = process.env.CONTRATO;
const leitor = createPublicClient({ chain: foundry, transport: http(RPC) });
const pagador = createWalletClient({ chain: foundry, transport: http(RPC), account: privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d') });
const ler = (f, ...args) => leitor.readContract({ address: C, abi, functionName: f, args });
// v3: o registro é proposto e só vale depois da espera (10 s no contrato de teste). Avança o relógio
// do anvil, minera um bloco e deixa o servidor marcar que valeu.
const emVigor = async () => (await ler('registroEmVigor'))[0];
async function publicarEpoca() {
  const r = await publicarProposta();
  if (!r) return r;
  const n = BigInt(db.prepare('SELECT MAX(numero) n FROM epocas').get().n);
  assert.ok((await emVigor()) < n, 'proposta valeu antes da espera');
  await leitor.request({ method: 'evm_increaseTime', params: [11] });
  await leitor.request({ method: 'evm_mine', params: [] });
  assert.equal(await emVigor(), n, 'proposta não passou a valer depois da espera');
  await acompanharRegistros();
  assert.equal(db.prepare('SELECT valeu FROM epocas WHERE numero = ?').get(Number(n)).valeu, 1, 'banco não marcou que valeu');
  return r;
}

const X = '0x1000000000000000000000000000000000000001'; // identidade A: ligada depois do registro, não saca
const Z = '0x2000000000000000000000000000000000000002'; // identidade B: saca "no meio" (corrida)
const Y = '0x3000000000000000000000000000000000000003'; // a carteira de verdade
const W = '0x4000000000000000000000000000000000000004'; // outro minerador qualquer

// minera blocos sintéticos: [{conta: peso}]
let ultimo = 0;
const insBloco = db.prepare('INSERT INTO blocos (numero, minuto, recompensa, peso_total, mineradores, fechado_em) VALUES (?, ?, ?, ?, ?, ?)');
const insTrab = db.prepare('INSERT INTO trab (bloco, cid, peso) VALUES (?, ?, ?)');
const lerConta = db.prepare('SELECT total FROM contas WHERE conta = ?');
const insConta = db.prepare(`INSERT INTO contas (conta, total, blocos, primeiro_bloco, ultimo_bloco) VALUES (?, ?, 1, ?, ?)
  ON CONFLICT(conta) DO UPDATE SET total = excluded.total, blocos = blocos + 1, ultimo_bloco = excluded.ultimo_bloco`);
const ganhoTotal = new Map();
function minerar(pesos) {
  db.transaction(() => {
    const n = ++ultimo;
    const rec = recompensaDoBloco(n);
    const total = Object.values(pesos).reduce((a, b) => a + b, 0);
    for (const [conta, peso] of Object.entries(pesos)) {
      insTrab.run(n, idDe(conta), peso);
      const ganho = (rec * BigInt(peso)) / BigInt(total);
      ganhoTotal.set(conta, (ganhoTotal.get(conta) || 0n) + ganho);
      const antes = BigInt(lerConta.get(conta)?.total || '0');
      insConta.run(conta, (antes + ganho).toString(), n, n);
    }
    insBloco.run(n, n - 1, rec.toString(), total, Object.keys(pesos).length, Number(process.env.INICIO) + n * 60);
    db.prepare("INSERT INTO estado (chave, valor) VALUES ('ultimo_bloco', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor").run(String(n));
  })();
  preencherHashes();
}
const ligar = (conta, destino) => db.prepare('UPDATE contas SET destino = ? WHERE conta = ?').run(destino, conta);
async function sacar(conta) {
  const p = (await prova(conta.toLowerCase()));
  if (!p?.prova) return 0n;
  const ja = await ler('sacado', conta);
  if (BigInt(p.total) <= ja) return 0n;
  const hash = await pagador.writeContract({ address: C, abi, functionName: 'sacar', args: [conta, BigInt(p.total), p.prova] });
  const r = await leitor.waitForTransactionReceipt({ hash });
  assert.equal(r.status, 'success', 'saque revertido');
  return BigInt(p.total) - ja;
}
const folha = (conta) => db.prepare('SELECT total FROM destinos WHERE destino = ?').get(conta.toLowerCase())?.total || '0';
const g = (v) => formatEther(v);

// 1) blocos 1-2: X, Z, Y e W minerando; registro 1
minerar({ [X]: 1, [Z]: 2, [Y]: 3, [W]: 4 });
minerar({ [X]: 1, [Z]: 2, [Y]: 3, [W]: 4 });
assert.ok(await publicarEpoca(), 'registro 1 não publicou');
console.log(`registro 1: X ${g(BigInt(folha(X)))}, Z ${g(BigInt(folha(Z)))}, Y ${g(BigInt(folha(Y)))}`);
const xAntes = BigInt(folha(X)), zAntes = BigInt(folha(Z));

// 2) X e Z são ligadas à carteira Y DEPOIS do registro 1.
ligar(X, Y); ligar(Z, Y);
// Corrida: Z saca com a prova do registro 1 depois que o servidor leu `sacado(Z)` = 0 e antes do
// registro 2 sair. Para reproduzir esse pior caso, a etapa 1 é feita com a leitura "velha" (0):
// primeiro o servidor faz a etapa 1 (lendo 0), e só então Z saca, antes da publicação.
const publicacao = { publicarEpoca };
minerar({ [X]: 1, [Z]: 1, [Y]: 1, [W]: 1 });
// faz a etapa 1 à mão exatamente como o servidor (sacado lido = 0 para os dois)
db.prepare("UPDATE destinos SET total = '0' WHERE destino IN (?, ?)").run(X, Z);
db.prepare("INSERT INTO mudancas (conta, valor, lido, epoca) VALUES (?, ?, '0', NULL), (?, ?, '0', NULL)").run(X, xAntes.toString(), Z, zAntes.toString());
const zSacou = await sacar(Z); // Z saca com a prova antiga, que ainda vale
assert.equal(zSacou, zAntes, 'Z deveria conseguir sacar com a prova antiga');
console.log(`Z sacou ${g(zSacou)} com a prova antiga, no meio da mudança`);
assert.ok(await publicacao.publicarEpoca(), 'registro 2 não publicou');
assert.equal(folha(X), '0'); assert.equal(folha(Z), '0');
assert.equal((await prova(X.toLowerCase())).prova, null, 'X ainda tem folha no registro 2');
assert.equal(await sacar(Z), 0n, 'Z sacou de novo depois da etapa 1');
console.log('registro 2 (etapa 1): X e Z sem saldo no registro; Z não consegue sacar de novo');

// 3) registro 3: etapa 2 — só o que X NÃO sacou vai para Y; o que Z já sacou não é repetido
minerar({ [Y]: 1, [W]: 1 });
const yAntes = BigInt(folha(Y));
assert.ok(await publicacao.publicarEpoca(), 'registro 3 não publicou');
const yDepois = BigInt(folha(Y));
assert.equal(db.prepare('SELECT COUNT(*) n FROM mudancas').get().n, 0, 'mudanças pendentes não foram concluídas');
assert.equal(folha(Z), zAntes.toString(), 'o saque de Z no meio não voltou a contar na folha dela');
assert.equal(folha(X), '0');
console.log(`registro 3 (etapa 2): Y subiu ${g(yDepois - yAntes)} (inclui os ${g(xAntes)} de X e nada de Z)`);

// 4) Y saca tudo; confere as contas finais
const ySacou = await sacar(Y);
const esperadoY = ganhoTotal.get(Y) + ganhoTotal.get(X) + (ganhoTotal.get(Z) - zAntes);
assert.equal(ySacou, esperadoY, `Y deveria receber ${esperadoY} (dele + tudo de X + o que Z ganhou depois de ligar), recebeu ${ySacou}`);
const wSacou = await sacar(W);
assert.equal(wSacou, ganhoTotal.get(W));
const supply = await ler('totalSupply');
const tudo = [...ganhoTotal.values()].reduce((a, b) => a + b, 0n);
assert.equal(supply, tudo, 'emitido diferente do minerado');
assert.equal(await ler('balanceOf', Y), esperadoY);
assert.equal(await ler('balanceOf', Z), zAntes);
assert.equal(await ler('balanceOf', X), 0n);
console.log(`Y recebeu ${g(ySacou)} = dele + tudo de X + o de Z depois de ligar; Z ficou com ${g(zAntes)} que sacou sozinho`);
console.log(`emitido ${g(supply)} = total minerado ${g(tudo)} (nada pago duas vezes) ✓`);

// 5) caso simples (sem corrida), passando pelo servidor de ponta a ponta: identidade V ligada depois
const V = '0x5000000000000000000000000000000000000005';
minerar({ [V]: 5, [W]: 5 });
assert.ok(await publicacao.publicarEpoca());
const vAntes = BigInt(folha(V));
ligar(V, Y);
minerar({ [W]: 1 });
assert.ok(await publicacao.publicarEpoca()); // etapa 1 feita pelo próprio servidor
assert.equal(folha(V), '0');
assert.equal(db.prepare('SELECT epoca FROM mudancas WHERE conta = ?').get(V.toLowerCase())?.epoca > 0, true, 'etapa 1 sem época');
minerar({ [W]: 1 });
const y1 = BigInt(folha(Y));
assert.ok(await publicacao.publicarEpoca()); // etapa 2
assert.equal(BigInt(folha(Y)) - y1, vAntes, 'Y não recebeu o saldo de V');
assert.equal(await sacar(Y), vAntes);
console.log(`caso simples: V (${g(vAntes)}) passou para Y em dois registros e Y sacou ✓`);
// 6) contrato versão 4 (fila): a etapa 1 ainda ESPERA valer quando o próximo registro sai. Enquanto ela
//    espera, a identidade ainda saca pelo registro anterior (folha cheia). A etapa 2 só pode ler o
//    "sacado" depois que a etapa 1 valer; senão a carteira ligada recebe o que a identidade também sacou.
const U = '0x6000000000000000000000000000000000000006';
minerar({ [U]: 5, [W]: 5 });
assert.ok(await publicacao.publicarEpoca());
const uAntes = BigInt(folha(U));
ligar(U, Y);
minerar({ [W]: 1 });
const nEtapa1 = await publicarProposta(); // etapa 1, fica esperando (o relógio não anda)
assert.ok(nEtapa1, 'etapa 1 não foi proposta');
assert.equal(folha(U), '0');
minerar({ [W]: 1 });
const yAntesFila = BigInt(folha(Y));
const nSeguinte = await publicarProposta(); // entra na fila com a etapa 1 ainda esperando
assert.equal(nSeguinte, nEtapa1 + 1, 'o registro seguinte deveria entrar na fila');
assert.equal(db.prepare('SELECT COUNT(*) n FROM mudancas WHERE conta = ?').get(U.toLowerCase()).n, 1, 'a etapa 2 rodou com a etapa 1 ainda esperando');
assert.equal(BigInt(folha(Y)), yAntesFila, 'Y recebeu o saldo de U antes da etapa 1 valer');
// U saca agora, com a prova do registro em vigor (a etapa 1 ainda não vale): o pior caso
const uSacou = await sacar(U);
assert.equal(uSacou, uAntes, 'U deveria sacar tudo com a prova do registro em vigor');
// as duas propostas valem
await leitor.request({ method: 'evm_increaseTime', params: [11] });
await leitor.request({ method: 'evm_mine', params: [] });
await acompanharRegistros();
assert.equal(Number(await emVigor()), nSeguinte);
// agora a etapa 2: lê que U já sacou tudo e não passa nada para Y
minerar({ [W]: 1 });
assert.ok(await publicacao.publicarEpoca());
assert.equal(db.prepare('SELECT COUNT(*) n FROM mudancas').get().n, 0, 'a etapa 2 não foi concluída');
assert.equal(BigInt(folha(Y)), yAntesFila, 'Y não podia receber nada de U (U sacou tudo sozinho)');
assert.equal(await sacar(U), 0n, 'U não pode sacar de novo');
assert.equal(await ler('balanceOf', U), uAntes);
console.log(`fila: a etapa 2 esperou a etapa 1 valer; U sacou ${g(uAntes)} no meio e Y não recebeu de novo (nada pago duas vezes) ✓`);

const ultimaNoBanco = db.prepare('SELECT MAX(numero) n FROM epocas').get().n;
assert.equal(BigInt(ultimaNoBanco), await emVigor(), 'número do registro no banco diferente do contrato');
console.log(`número do último registro no banco = no contrato (${ultimaNoBanco}) ✓`);
console.log('distribuído na rede', g(await ler('distribuido')), '| emitido', g(await ler('totalSupply')));
process.exit(0);
