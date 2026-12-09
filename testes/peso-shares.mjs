// Valor das shares (auditoria C1): o mesmo trabalho tem que valer o mesmo, qualquer que seja o jeito
// de declarar o `t`. Desde a fase 4 o `t` é do servidor (comum/trabalho.js): o declarado é ignorado. Roda isolado, com banco temporário e sem blockchain:
//   docker run --rm -v "$PWD":/w -w /w node:20 sh -c \
//     'BANCO=/tmp/peso.db SEGREDO=teste DIFIC_MIN=8 INICIO=$(($(date +%s)-3600)) node testes/peso-shares.mjs'
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const { receberShares, desafioDoMinuto, minutoAtual, tDaConta } = await import('../servidor/src/minerio.js');
const { db, idDe } = await import('../servidor/src/db.js');
const { criarHasher } = await import('../comum/hasher.js');

const DMIN = Number(process.env.DIFIC_MIN);
const HASHES = 100_000, RODADAS = 120;
const ESPERADO = HASHES / 2 ** DMIN; // peso justo por rodada
const T_OFICIAL = DMIN + Math.floor(Math.log2(ESPERADO / 15)); // o que o cliente oficial escolhe
const m = minutoAtual();
const des = desafioDoMinuto(m);
const sha = (b) => createHash('sha256').update(b).digest();
const zeros = (h) => { let n = 0; for (const b of h) { if (b === 0) { n += 8; continue; } return n + Math.clz32(b) - 24; } return n; };
function zerosDe(conta, nonce) {
  const buf = Buffer.alloc(60); des.forEach((v, i) => (buf[i] = v)); Buffer.from(conta.slice(2), 'hex').copy(buf, 32);
  buf.writeBigUInt64LE(nonce, 52); return zeros(sha(buf));
}
function achar(conta, n, t, inicio = 0) {
  const h = criarHasher(des, Buffer.from(conta.slice(2), 'hex'));
  return h.buscar(inicio, 0, n, t).achados.map(BigInt);
}
const enviar = (conta, t, nonces) => {
  let r; for (let i = 0; i < nonces.length; i += 64) r = receberShares({ conta, minuto: m, t, nonces: nonces.slice(i, i + 64).map(String) });
  assert.ok(!r || !r.erro, r?.erro); return r;
};
// histórico: o endereço minerou ESPERADO por minuto nos 10 blocos anteriores
let nb = 0;
const insBloco = db.prepare("INSERT INTO blocos (numero, minuto, recompensa, peso_total, mineradores, fechado_em) VALUES (?, ?, '0', 0, 0, 0)");
for (let i = 10; i >= 1; i--) insBloco.run(++nb, m - i);
const insTrab = db.prepare('INSERT INTO trab (bloco, cid, peso) VALUES (?, ?, ?)');
const comHistorico = (conta) => { for (let b = 1; b <= 10; b++) insTrab.run(b, idDe(conta), Math.round(ESPERADO)); return conta; };
let seq = 0;
// o `t` do servidor para quem tem histórico é o mesmo que o cliente oficial escolheria pelo ritmo
const nova = () => '0xb' + (++seq).toString(16).padStart(39, '0');

const soma = { honesto: 0, porShare: 0, melhorT: 0, duasMaquinas: 0, duasMaquinasZipAntigo: 0, duasMaquinasMenorDepois: 0, novoHonesto: 0, novoMelhorT: 0 };
for (let r = 0; r < RODADAS; r++) {
  // minerador oficial: um `t` por minuto
  let c = comHistorico(nova());
  soma.honesto += enviar(c, T_OFICIAL, achar(c, HASHES, T_OFICIAL))?.pesoNoMinuto || 0;

  // trapaça antiga: cada share declarada com os zeros que realmente tem (as maiores primeiro)
  c = comHistorico(nova());
  const porT = new Map();
  for (const n of achar(c, HASHES, DMIN)) { const t = Math.min(48, zerosDe(c, n)); porT.set(t, [...(porT.get(t) || []), n]); }
  let p = 0;
  for (const t of [...porT.keys()].sort((a, b) => b - a)) p = enviar(c, t, porT.get(t)).pesoNoMinuto;
  soma.porShare += p;

  // trapaça: espera o fim do minuto, vê os hashes e declara o `t` que mais renderia. O servidor
  // ignora o declarado e confere tudo pelo `t` dele, então o melhor que dá é declarar o do servidor.
  const melhor = (conta) => {
    const tServ = tDaConta(conta, m);
    const ns = achar(conta, HASHES, DMIN).map((n) => [n, zerosDe(conta, n)]);
    let melhorT = DMIN, melhorV = -1;
    for (let t = DMIN; t <= 48; t++) { const v = ns.filter((x) => x[1] >= Math.max(t, tServ)).length * 2 ** (tServ - DMIN); if (v > melhorV) { melhorV = v; melhorT = t; } }
    return enviar(conta, melhorT, ns.filter((x) => x[1] >= melhorT).map((x) => x[0]))?.pesoNoMinuto || 0;
  };
  c = comHistorico(nova()); soma.melhorT += melhor(c);

  // duas máquinas honestas no mesmo endereço, cada uma com metade do ritmo (e um `t` a menos)
  // a) cliente novo: as duas já usam o `t` que o servidor travou (combinado no minuto anterior)
  c = comHistorico(nova());
  enviar(c, T_OFICIAL - 1, achar(c, HASHES / 2, T_OFICIAL - 1));
  soma.duasMaquinas += enviar(c, T_OFICIAL - 1, achar(c, HASHES / 2, T_OFICIAL - 1, 1 << 30))?.pesoNoMinuto || 0;
  // b) pior caso (zip antigo, minuto inteiro com o `t` diferente): a 2ª máquina recebe menos, nunca mais
  c = comHistorico(nova());
  enviar(c, T_OFICIAL - 1, achar(c, HASHES / 2, T_OFICIAL - 1));
  soma.duasMaquinasZipAntigo += enviar(c, T_OFICIAL, achar(c, HASHES / 2, T_OFICIAL, 1 << 30))?.pesoNoMinuto || 0;
  // c) a máquina de `t` menor chega depois: as shares dela são conferidas pelo `t` travado (justo)
  c = comHistorico(nova());
  enviar(c, T_OFICIAL, achar(c, HASHES / 2, T_OFICIAL));
  soma.duasMaquinasMenorDepois += enviar(c, T_OFICIAL - 1, achar(c, HASHES / 2, T_OFICIAL - 1, 1 << 30))?.pesoNoMinuto || 0;

  // endereço novo (sem histórico): o cliente oficial começa com t = dificMin
  c = nova(); soma.novoHonesto += enviar(c, DMIN, achar(c, HASHES, DMIN))?.pesoNoMinuto || 0;
  c = nova(); soma.novoMelhorT += melhor(c);
}
console.log(`${RODADAS} rodadas de ${HASHES} hashes; peso justo por rodada = ${ESPERADO.toFixed(1)} (t do servidor: ${T_OFICIAL} com histórico, ${DMIN} sem)`);
const razao = {};
for (const [k, v] of Object.entries(soma)) { razao[k] = v / RODADAS / ESPERADO; console.log(`${k.padEnd(24)} ${razao[k].toFixed(3)}x o justo`); }
assert.ok(Math.abs(razao.honesto - 1) < 0.1, 'honesto deveria receber o justo');
assert.ok(Math.abs(razao.novoHonesto - 1) < 0.1, 'endereço novo honesto deveria receber o justo');
assert.ok(Math.abs(razao.duasMaquinas - 1) < 0.15, 'duas máquinas honestas deveriam receber o justo');
assert.ok(Math.abs(razao.duasMaquinasMenorDepois - 1) < 0.15, 'máquina de t menor chegando depois deveria receber o justo');
assert.ok(razao.duasMaquinasZipAntigo <= 1.05, 'com t diferente no mesmo minuto ninguém pode ganhar a mais');
assert.ok(razao.porShare < 1.1, 'trapaça por share não pode render mais que o justo');
assert.ok(razao.melhorT < 1.1, 'escolher o t no fim do minuto não pode render mais que o justo');
assert.ok(razao.novoMelhorT < 1.1, 'endereço novo trapaceando não pode render mais que o justo');
assert.equal(tDaConta(nova(), m), DMIN, 'endereço sem histórico começa no mínimo');
// teto de shares por endereço por minuto (endereço novo numa máquina muito rápida)
{
  const c = nova();
  const mt = minutoAtual(); // o teste todo pode ter passado da virada do minuto
  const ns = criarHasher(desafioDoMinuto(mt), Buffer.from(c.slice(2), 'hex')).buscar(0, 0, 1_500_000, DMIN).achados.map(BigInt);
  assert.ok(ns.length > 5000, 'precisa de mais de 5000 shares para o teste');
  let r; for (let i = 0; i < ns.length; i += 64) r = receberShares({ conta: c, minuto: mt, t: DMIN, nonces: ns.slice(i, i + 64).map(String) });
  assert.ok(!r.erro, r.erro);
  assert.equal(r.pesoNoMinuto, 5000, 'no máximo 5000 shares por endereço por minuto');
  console.log(`teto: ${ns.length} shares mandadas, 5000 aceitas`);
}
console.log('ok ✓');
process.exit(0);
