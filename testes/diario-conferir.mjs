// Registro v2 + ferramenta de conferência (fase 3), de ponta a ponta num anvil local:
//  - registros 1 e 2 no formato antigo (v1), com uma identidade X ligada pelo jeito antigo (sem número);
//  - o diário começa no registro 3 (como vai acontecer na produção), com uma mudança no meio;
//  - pagamento com parte para os mineradores (reciclado), vínculo novo com número, reapresentação
//    de assinatura recusada, troca de vínculo, e uma publicação que falha depois de atribuir;
//  - a conferência (comum/conferir.js) refaz tudo e confere com o contrato;
//  - adulterações (diário, saldo, peso de um bloco) são pegas.
// Ver testes/rodar-diario-conferir.sh
import assert from 'node:assert/strict';
import fs from 'node:fs';

const fetchReal = globalThis.fetch;
const falha = { simulacao: false, seletor: 'nenhum' };
globalThis.fetch = async (url, op) => {
  if (falha.simulacao && String(op?.body).includes('eth_call') && String(op?.body).includes(falha.seletor)) {
    throw new TypeError('fetch failed (simulação derrubada, teste)'); // fica falhando até o teste desligar (o viem tenta de novo)
  }
  return fetchReal(url, op);
};

const { createPublicClient, createWalletClient, http, parseAbi, toFunctionSelector } = await import('../servidor/node_modules/viem/_esm/index.js');
const { privateKeyToAccount } = await import('../servidor/node_modules/viem/_esm/accounts/index.js');
const { foundry } = await import('../servidor/node_modules/viem/_esm/chains/index.js');
await import('../servidor/src/index.js'); // o servidor de verdade, na porta PORTA
const { db, idDe } = await import('../servidor/src/db.js');
const { recompensaDoBloco } = await import('../comum/curva.js');
const { preencherHashes } = await import('../servidor/src/minerio.js');
const pub = await import('../servidor/src/publicacao.js');
const diario = await import('../servidor/src/diario.js');
const { exportarRegistro, pastaRegistros } = await import('../servidor/src/registros.js');
const { conferir } = await import('../comum/conferir.js');
falha.seletor = toFunctionSelector('function publicar(uint64,uint256,bytes32,bytes32,bytes)').slice(2); // v3

const RPC = process.env.RPC_URL, C = process.env.CONTRATO, API = `http://127.0.0.1:${process.env.PORTA}`;
const abi = parseAbi([
  'function sacar(address conta, uint256 total, bytes32[] prova)',
  'function pagar(address recebedor, uint256 valor, uint16 queimaBps, uint16 mineradoresBps, bytes32 ref)',
  'function balanceOf(address) view returns (uint256)',
  'function registroEmVigor() view returns (uint64, uint64, uint256, bytes32, bytes32)',
  'function cancelar()',
]);
const leitor = createPublicClient({ chain: foundry, transport: http(RPC) });
const chave = {
  X: privateKeyToAccount('0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6'), // identidade
  Y: privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a'), // carteira
  Z: privateKeyToAccount('0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a'), // identidade
};
const X = chave.X.address.toLowerCase(), Y = chave.Y.address.toLowerCase(), Z = chave.Z.address.toLowerCase();
const W = '0x4000000000000000000000000000000000000004';
const carteiraY = createWalletClient({ chain: foundry, transport: http(RPC), account: chave.Y });
const post = (p, b) => fetchReal(API + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
let ok = 0;
const caso = (nome) => { console.log('ok  ', nome); ok++; };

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
async function sacarY() {
  const p = (await pub.prova(Y));
  const h = await carteiraY.writeContract({ address: C, abi, functionName: 'sacar', args: [Y, BigInt(p.total), p.prova] });
  assert.equal((await leitor.waitForTransactionReceipt({ hash: h })).status, 'success');
}
// v3: proposta → espera (10 s no contrato de teste) → vale. Avança o relógio do anvil e minera um bloco.
const emVigor = async () => Number((await leitor.readContract({ address: C, abi, functionName: 'registroEmVigor' }))[0]);
async function valer() {
  await leitor.request({ method: 'evm_increaseTime', params: [11] });
  await leitor.request({ method: 'evm_mine', params: [] });
  await pub.acompanharRegistros();
}
const publicar = async () => { const n = await pub.publicarEpoca(); if (n) { assert.equal(await emVigor(), n - 1, 'valeu antes da espera'); await valer(); assert.equal(await emVigor(), n); } return n; };
const conferirTudo = (mais = {}) => conferir({ api: API, rpc: RPC, porMinuto: 1000, referencia: { contrato: C, desdeBloco: 0n, registrosSemDiario: 2, ...mais } });

// ---- era v1: registros 1 e 2, X ligada pelo jeito antigo depois do registro 1
minerar({ [X]: 2, [Y]: 1, [W]: 1 });
assert.equal(await publicar(), 1);
let r = await post('/api/vincular', { conta: X, destino: Y, assinatura: await chave.X.signMessage({ message: `Grão: enviar o GRAO minerado por ${X} para ${Y}` }) });
assert.equal(r.status, 200, JSON.stringify(r)); assert.equal(r.ordem, 1);
minerar({ [X]: 1, [Y]: 1, [W]: 2 });
assert.equal(await publicar(), 2); // etapa 1 de X
// transição: apaga o diário como se o código novo entrasse agora, depois do registro 2
db.exec("DELETE FROM diario; DELETE FROM vinculos; DELETE FROM estado WHERE chave = 'diario_desde_registro'");
diario.iniciarDiario();
assert.equal(diario.primeiroComDiario(), 3);
for (const n of [1, 2]) await exportarRegistro(n);
assert.equal(JSON.parse(fs.readFileSync(`${pastaRegistros}/2.json`)).formato, 'grao-registro-v1');
caso('registros 1 e 2 no formato antigo; diário começa no 3 com a mudança de X no meio');

// ---- registro 3: etapa 2 de X (o saldo dela vai para Y)
minerar({ [X]: 1, [Y]: 2, [W]: 1 });
assert.equal(await publicar(), 3);
const reg3 = JSON.parse(fs.readFileSync(`${pastaRegistros}/3.json`));
assert.equal(reg3.formato, 'grao-registro-v2');
assert.deepEqual(reg3.diario.map((l) => l.t), ['inicio', 'vinculo', 'atribuicao', 'etapa2']);
caso('registro 3 é v2: diário com início, vínculo antigo, atribuição e etapa 2');

// ---- registro 4: Y saca e paga com 30% para os mineradores (reciclado)
await sacarY();
const valor = 1000n * 10n ** 18n;
let h = await carteiraY.writeContract({ address: C, abi, functionName: 'pagar', args: [W, valor, 1000, 3000, '0x' + '11'.repeat(32)] });
assert.equal((await leitor.waitForTransactionReceipt({ hash: h })).status, 'success');
minerar({ [Y]: 1, [W]: 3 });
minerar({ [X]: 2, [W]: 1 });
assert.equal(await publicar(), 4);
const reg4 = JSON.parse(fs.readFileSync(`${pastaRegistros}/4.json`));
assert.ok(reg4.diario.some((l) => l.t === 'reciclado' && BigInt(l.naRede) === (valor * 3000n) / 10000n), 'reciclado no diário');
caso('registro 4: pagamento com 30% para os mineradores, dividido e anotado no diário');

// ---- vínculos com número: Z → Y (nº 1), reapresentar a mesma assinatura é recusado, Z → W (nº 2)
minerar({ [Z]: 3, [Y]: 1 });
const msg1 = `Grão: enviar o GRAO minerado por ${Z} para ${Y} (vínculo nº 1)`;
const ass1 = await chave.Z.signMessage({ message: msg1 });
r = await post('/api/vincular', { conta: Z, destino: Y, assinatura: ass1, ordem: 1 });
assert.equal(r.status, 200, JSON.stringify(r));
const msg2 = `Grão: enviar o GRAO minerado por ${Z} para ${W} (vínculo nº 2)`;
r = await post('/api/vincular', { conta: Z, destino: W, assinatura: await chave.Z.signMessage({ message: msg2 }), ordem: 2 });
assert.equal(r.status, 200, JSON.stringify(r));
r = await post('/api/vincular', { conta: Z, destino: Y, assinatura: ass1, ordem: 1 });
assert.equal(r.status, 409, 'reapresentar o vínculo nº 1 deveria ser recusado');
r = await post('/api/vincular', { conta: Z, destino: Y, assinatura: await chave.Z.signMessage({ message: `Grão: enviar o GRAO minerado por ${Z} para ${Y}` }) });
assert.equal(r.status, 409, 'mensagem sem número depois do primeiro vínculo deveria ser recusada');
assert.equal((await fetchReal(`${API}/api/vinculo/${Z}`).then((x) => x.json())).destino, W.toLowerCase());
caso('vínculo com número: nº 1 e nº 2 aceitos; reapresentar a assinatura nº 1 e a mensagem sem número são recusados');

// ---- registro 5: uma tentativa falha depois de atribuir (simulação derrubada); a seguinte publica
minerar({ [Z]: 1, [W]: 1 });
falha.simulacao = true;
await assert.rejects(pub.publicarEpoca(), /simulação derrubada/);
falha.simulacao = false;
minerar({ [Z]: 2, [Y]: 1 });
assert.equal(await publicar(), 5);
const reg5 = JSON.parse(fs.readFileSync(`${pastaRegistros}/5.json`));
assert.equal(reg5.diario.filter((l) => l.t === 'atribuicao').length, 2, 'as duas atribuições (a da tentativa que falhou e a da que deu certo) estão no diário');
caso('tentativa que falhou depois de atribuir: a atribuição dela fica no diário do registro seguinte');
minerar({ [W]: 1 }); // um bloco ainda sem registro

// ---- a conferência refaz tudo
let c = await conferirTudo();
for (const p of c.problemas) console.log('   problema:', p);
assert.ok(c.ok, 'a conferência deveria passar');
assert.equal(c.registros.length, 5);
assert.deepEqual(c.registros.map((x) => x.formato), ['v1', 'v1', 'v2', 'v2', 'v2']);
assert.equal(c.resumo.blocos, ultimo);
assert.ok(c.avisos.some((a) => /antes da fase 3/.test(a)), 'aviso do vínculo antigo sem assinatura guardada');
caso(`conferência independente: ${c.resumo.blocos} blocos, 5 registros (3 refeitos do zero), ${c.resumo.saques} saque(s) e ${c.resumo.pagamentos} pagamento(s) — tudo confere`);

// ---- adulterações são pegas
const arq4 = `${pastaRegistros}/4.json`, original4 = fs.readFileSync(arq4, 'utf8');
const mexido = JSON.parse(original4);
const at = mexido.diario.find((l) => l.t === 'atribuicao');
at.linhas[0][2] = (BigInt(at.linhas[0][2]) + 1n).toString();
fs.writeFileSync(arq4, JSON.stringify(mexido));
c = await conferirTudo();
assert.ok(!c.ok && c.problemas.some((p) => /registro 4/.test(p)), 'diário adulterado deveria ser pego');
fs.writeFileSync(arq4, original4);
caso('diário adulterado (1 unidade a mais numa atribuição): pego');

const mexido2 = JSON.parse(original4);
mexido2.saldos[0][1] = (BigInt(mexido2.saldos[0][1]) + 5n).toString();
fs.writeFileSync(arq4, JSON.stringify(mexido2));
c = await conferirTudo();
assert.ok(!c.ok && c.problemas.some((p) => /registro 4: raiz refeita dos saldos/.test(p)), 'saldo adulterado deveria ser pego');
fs.writeFileSync(arq4, original4);
caso('saldo adulterado no arquivo do registro: pego (raiz não bate com a da rede)');

const t = db.prepare('SELECT bloco, cid, peso FROM trab WHERE bloco = 2 LIMIT 1').get();
db.prepare('UPDATE trab SET peso = ? WHERE bloco = ? AND cid = ?').run(t.peso + 1, t.bloco, t.cid);
c = await conferirTudo();
assert.ok(!c.ok && c.problemas.some((p) => /bloco 2: o hash refeito/.test(p)), 'peso adulterado deveria ser pego');
db.prepare('UPDATE trab SET peso = ? WHERE bloco = ? AND cid = ?').run(t.peso, t.bloco, t.cid);
caso('peso de um minerador num bloco antigo adulterado no banco: pego (hash do bloco)');

// ---- o que antes só gerava aviso agora reprova
const comMudanca = async (numero, mudar) => {
  const arq = `${pastaRegistros}/${numero}.json`, original = fs.readFileSync(arq, 'utf8');
  const j = JSON.parse(original); mudar(j); fs.writeFileSync(arq, JSON.stringify(j));
  try { return await conferirTudo(); } finally { fs.writeFileSync(arq, original); }
};
const pega = (nome, r, texto) => { assert.ok(!r.ok && r.problemas.some((p) => texto.test(p)), `${nome}: deveria reprovar; ${r.problemas.slice(0, 3)}`); caso(`${nome}: pego`); };
pega('registro 5 sem o diário', await comMudanca(5, (j) => { delete j.diario; }), /registro 5: tem o diário/);
pega('registro 5 "no formato antigo"', await comMudanca(5, (j) => { delete j.diario; j.formato = 'grao-registro-v1'; }), /registro 5: tem o diário/);
pega('diário vazio no primeiro registro com diário', await comMudanca(3, (j) => { j.diario = []; }), /registro 3: o diário/);
pega('segundo começo no diário', await comMudanca(5, (j) => {
  // um começo novo que "explica" sozinho os saldos do registro 4
  const r4 = JSON.parse(original4);
  j.diario.unshift({ t: 'inicio', registro: 4, blocosPublicados: r4.blocos, recicladoDistribuido: '0', contas: [], destinos: r4.saldos, mudancas: [] });
}), /registro 5: o diário começa uma vez só/);
pega('vínculo novo sem assinatura', await comMudanca(5, (j) => { j.diario.find((l) => l.t === 'vinculo').assinatura = null; }), /registro 5: .*assinatura da própria identidade/);
pega('atribuição retirada do diário', await comMudanca(4, (j) => { j.diario = j.diario.filter((l) => l.t !== 'atribuicao'); }), /registro 4: a divisão vai até o último bloco/);
pega('registro com o endereço de outro contrato', await comMudanca(4, (j) => { j.contrato = Y; }), /registro 4: contrato = o oficial/);
pega('servidor aponta para outro contrato', await conferirTudo({ contrato: '0x' + '9'.repeat(40) }).catch((e) => ({ ok: false, problemas: ['não terminou: ' + e.message] })), /o servidor diz que o contrato|não terminou/);
{ // sem dizer que os registros 1 e 2 são antigos (é assim no contrato oficial), eles reprovam
  const r1 = await conferirTudo({ registrosSemDiario: 0 });
  pega('registro sem diário quando nenhum é permitido', r1, /registro 1: tem o diário/);
}

c = await conferirTudo();
assert.ok(c.ok, c.problemas[0]);

// ---- v3: registro 6 proposto e ainda esperando: a conferência confere antes de valer
assert.equal(await pub.publicarEpoca(), 6);
assert.equal(await emVigor(), 5);
c = await conferirTudo();
for (const p of c.problemas) console.log('   problema:', p);
assert.ok(c.ok, 'proposta esperando deveria conferir');
assert.equal(c.resumo.esperando?.numero, 6);
assert.ok(c.avisos.some((a) => /registro 6 está proposto/.test(a)));
caso('registro 6 proposto e esperando: a conferência já confere ele antes de valer');

// ---- o guardião cancela o 6: o servidor desfaz no banco, a conferência passa a ignorar o cancelado
const guardiao = createWalletClient({ chain: foundry, transport: http(RPC), account: privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d') });
h = await guardiao.writeContract({ address: C, abi, functionName: 'cancelar' });
assert.equal((await leitor.waitForTransactionReceipt({ hash: h })).status, 'success');
await pub.acompanharRegistros();
assert.equal(db.prepare('SELECT MAX(numero) n FROM epocas').get().n, 5, 'registro 6 cancelado ficou no banco');
c = await conferirTudo();
for (const p of c.problemas) console.log('   problema:', p);
assert.ok(c.ok, 'depois do cancelamento deveria conferir');
assert.equal(c.resumo.esperando, null);
assert.ok(c.avisos.some((a) => /registro 6 .* foi cancelado/.test(a)));
caso('registro 6 cancelado pelo guardião: desfeito no banco; a conferência avisa e continua batendo');

// ---- proposto de novo, vale, e tudo confere com 6 registros
assert.equal(await publicar(), 6);
c = await conferirTudo();
for (const p of c.problemas) console.log('   problema:', p);
assert.ok(c.ok); assert.equal(c.registros.length, 6);
caso('registro 6 proposto de novo e em vigor: conferência com 6 registros, tudo confere');
console.log(`\n${ok} casos ok ✓`);
process.exit(0);
