// Taxa paga pelo Grão: saque e envio de GRAO para quem não tem ETH.
//
// Uma chave só para isso (CHAVE_TAXAS), separada do publicador e com pouco ETH. Ela nunca mexe no
// GRAO de ninguém sozinha:
//  - saque: o contrato manda o GRAO sempre para a própria conta (sacar(conta, total, prova)), então a
//    chave só paga a taxa;
//  - envio: a pessoa assina no navegador uma autorização "permit" (padrão EIP-2612) que deixa esta
//    chave mover exatamente aquele valor, por poucos minutos, e um pedido "enviar X para Y". O
//    servidor confere as duas, manda o permit e o transferFrom, e guarda o pedido assinado.
//  - queima (Fazenda e Cápsula): a pessoa assina no navegador a própria transação de queima, e esta chave
//    só manda para ela o pouquinho de ETH que falta para a taxa. O GRAO sai direto da carteira dela para
//    ser destruído: nunca passa por aqui.
// Se a chave vazar, o estrago máximo é o ETH que estiver nela (e envios assinados nos poucos
// minutos em que valem).
//
// Limites contra abuso: por conta por dia (envios e saques), por IP por dia, e um teto de gasto por
// dia (em reais, convertido pelo preço do ETH; sem preço, um valor fixo).
import { createWalletClient, http, parseAbi, isAddress, verifyTypedData, verifyMessage, parseSignature, defineChain, nonceManager, formatUnits, parseTransaction, recoverTransactionAddress, keccak256 } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { config } from './config.js';
import { db, lerEstado, gravarEstado } from './db.js';
import { prova, leitor, ultimaEpoca } from './publicacao.js';
import { mercado } from './mercado.js';
import { refConhecida } from './queimas.js';
import { dadosDaQueima } from '../../comum/fazenda.js';

const env = process.env;
const cfg = {
  chave: env.CHAVE_TAXAS || '',
  tetoDiaBrl: Number(env.TAXAS_TETO_DIA_BRL || 5),
  operacoesDia: Number(env.TAXAS_OPERACOES_DIA || 500),
  enviosContaDia: Number(env.TAXAS_ENVIOS_CONTA_DIA || 5),
  saquesContaDia: Number(env.TAXAS_SAQUES_CONTA_DIA || 6),
  queimasContaDia: Number(env.TAXAS_QUEIMAS_CONTA_DIA || 10),
  queimaMaxWei: BigInt(Math.floor(Number(env.TAXAS_QUEIMA_MAX_ETH || 0.00002) * 1e18)), // o máximo de ETH mandado para uma queima
  ipDia: Number(env.TAXAS_IP_DIA || 30),
  ethBrlReserva: Number(env.TAXAS_ETH_BRL || 18000), // usado se o preço do ETH não estiver disponível
  avisoEth: Number(env.TAXAS_AVISO_ETH || 0.0005),
  prazoMaxS: 30 * 60, // um envio assinado vale no máximo 30 minutos
  // saque automático: só a partir deste valor (em GRAO) e no máximo estes por conta por dia;
  // conta separada dos saques manuais (tipo 'saque-auto'), que seguem com o limite deles
  autoMinimo: BigInt(Math.floor(Number(env.TAXAS_SAQUE_AUTO_MIN || 10000))) * 10n ** 18n,
  autoContaDia: Number(env.TAXAS_SAQUE_AUTO_CONTA_DIA || 26),
};

const abi = parseAbi([
  'function sacar(address conta, uint256 total, bytes32[] prova)',
  'function sacado(address) view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
  'function nonces(address) view returns (uint256)',
  'function allowance(address, address) view returns (uint256)',
  'function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function transferFrom(address from, address to, uint256 amount) returns (bool)',
  'function registroEmVigor() view returns (uint64 epoca_, uint64 blocos_, uint256 distribuido_, bytes32 raiz_, bytes32 hashBloco_)',
]);

export const taxasAtivo = Boolean(cfg.chave && config.rpc && config.contrato);
const conta = taxasAtivo ? privateKeyToAccount(cfg.chave, { nonceManager }) : null;
export const enderecoTaxas = conta ? conta.address.toLowerCase() : null;
const rede = defineChain({
  id: config.chainId, name: 'rede', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [config.rpc || 'http://127.0.0.1:8545'] } },
});
const escritor = conta ? createWalletClient({ chain: rede, transport: http(config.rpc), account: conta }) : null;
const c = { address: config.contrato, abi };

db.exec(`CREATE TABLE IF NOT EXISTS taxas (
  id INTEGER PRIMARY KEY,
  dia TEXT NOT NULL,          -- dia em Brasília (AAAA-MM-DD)
  tipo TEXT NOT NULL,         -- 'saque' | 'envio' | 'permit' | 'cancela' (tira a autorização que sobrou)
  conta TEXT NOT NULL,        -- quem sacou / quem enviou
  para TEXT,                  -- destino do envio
  valor TEXT,                 -- GRAO (wei)
  ip TEXT,
  tx TEXT,
  custo TEXT NOT NULL,        -- wei de ETH: estimado ao enviar, real depois do recibo
  estado TEXT NOT NULL,       -- 'enviada' | 'ok' | 'falhou'
  pedido TEXT,                -- envio: a mensagem assinada pela pessoa e a assinatura (JSON); permit: o cancelamento assinado, até não precisar mais
  quando INTEGER NOT NULL
)`);
db.exec('CREATE INDEX IF NOT EXISTS taxas_dia ON taxas (dia, conta)');

const hojeBrt = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const qContaDia = db.prepare("SELECT COUNT(*) n FROM taxas WHERE dia = ? AND conta = ? AND tipo = ?");
const qIpDia = db.prepare("SELECT COUNT(*) n FROM taxas WHERE dia = ? AND ip = ? AND tipo NOT IN ('permit', 'cancela')");
const qDia = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(CAST(custo AS INTEGER)), 0) gasto FROM taxas WHERE dia = ?");
const qOpsDia = db.prepare("SELECT COUNT(*) n FROM taxas WHERE dia = ? AND tipo NOT IN ('permit', 'cancela')");
const inserir = db.prepare('INSERT INTO taxas (dia, tipo, conta, para, valor, ip, tx, custo, estado, pedido, quando) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
const atualizar = db.prepare('UPDATE taxas SET custo = ?, estado = ? WHERE tx = ?');
const qTx = db.prepare('SELECT tipo, conta, para, valor, estado, tx FROM taxas WHERE tx = ?');

/** Mensagem que a pessoa assina junto com o permit (fica guardada como prova do pedido). */
export function mensagemEnvio(de, para, valor, prazo) {
  return `Grão: enviar ${valor} (wei) de GRAO de ${de.toLowerCase()} para ${para.toLowerCase()} (vale até ${prazo})`;
}

class Recusa extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

// teto do dia em wei de ETH, pelo preço do ETH em reais
async function tetoDiaWei() {
  let ethBrl = cfg.ethBrlReserva;
  try {
    const m = await mercado();
    if (m?.ethUsd && m?.usdBrl) ethBrl = m.ethUsd * m.usdBrl;
  } catch {}
  return BigInt(Math.floor((cfg.tetoDiaBrl / ethBrl) * 1e18));
}

async function conferirLimites(tipo, quem, ip, custoPrevisto) {
  const dia = hojeBrt();
  const porConta = tipo === 'saque' ? cfg.saquesContaDia : tipo === 'saque-auto' ? cfg.autoContaDia : tipo === 'queima' ? cfg.queimasContaDia : cfg.enviosContaDia;
  if (qContaDia.get(dia, quem, tipo).n >= porConta) {
    if (tipo === 'queima') throw new Recusa(`limite de ${porConta} pagamentos sem taxa por dia para esta carteira; amanhã libera de novo`, 429);
    throw new Recusa(tipo !== 'envio'
      ? `limite de ${porConta} saques sem taxa por dia para esta conta; amanhã libera de novo`
      : `limite de ${porConta} envios sem taxa por dia para esta carteira; amanhã libera de novo`, 429);
  }
  if (ip && qIpDia.get(dia, ip).n >= cfg.ipDia) throw new Recusa('limite de operações sem taxa por dia para esta conexão', 429);
  if (qOpsDia.get(dia).n >= cfg.operacoesDia) throw new Recusa('a taxa grátis de hoje acabou; use a sua própria carteira com ETH ou tente amanhã', 429);
  const { gasto } = qDia.get(dia);
  if (BigInt(gasto) + custoPrevisto > await tetoDiaWei()) throw new Recusa('a taxa grátis de hoje acabou; use a sua própria carteira com ETH ou tente amanhã', 429);
  const saldo = await leitor.getBalance({ address: conta.address });
  saldoCache = { em: Date.now(), valor: saldo };
  if (saldo < custoPrevisto * 2n) { avisarSaldo(saldo, true); throw new Recusa('a taxa grátis está sem saldo agora; tente mais tarde ou use a sua própria carteira com ETH', 503); }
}

// todas as transações saem uma de cada vez (a ordem dos nonces fica certa)
let fila = Promise.resolve();
const naFila = (fn) => { const r = fila.then(fn, fn); fila = r.catch(() => {}); return r; };

async function custoPrevisto(gas) {
  const f = await leitor.estimateFeesPerGas().catch(() => null);
  const preco = f?.maxFeePerGas ?? (await leitor.getGasPrice());
  return (gas * preco * 12n) / 10n;
}

// depois de mandar: espera o recibo e grava o custo real
function acompanhar(hash) {
  leitor.waitForTransactionReceipt({ hash, timeout: 180_000 }).then((r) => {
    atualizar.run((r.gasUsed * r.effectiveGasPrice).toString(), r.status === 'success' ? 'ok' : 'falhou', hash);
    if (r.status !== 'success') { console.error(`taxa: transação ${hash} falhou na rede`); varrerEm(1000); }
  }).catch((e) => console.error(`taxa: sem recibo de ${hash}:`, e.message))
    .finally(() => leitor.getBalance({ address: conta.address }).then((s) => avisarSaldo(s)).catch(() => {}));
}

let avisadoEm = 0;
function avisarSaldo(saldo, acabou = false) {
  const limite = BigInt(Math.floor(cfg.avisoEth * 1e18));
  if (saldo >= limite || Date.now() - avisadoEm < 12 * 3600e3 || !env.NTFY) return;
  avisadoEm = Date.now();
  fetch(env.NTFY, {
    method: 'POST',
    body: `A carteira que paga as taxas grátis (${conta.address}) está com ${formatUnits(saldo, 18)} ETH.${acabou ? ' Já está recusando pedidos.' : ''} Mande um pouco de ETH na rede Base para ela.`,
    headers: { Title: 'Grao: taxa gratis com pouco ETH', Priority: acabou ? 'high' : 'default', Tags: 'fuelpump' },
    signal: AbortSignal.timeout(20_000),
  }).catch((e) => console.error('ntfy da taxa falhou:', e.message));
}

// saldo de ETH da chave de taxas, lido no máximo a cada minuto (o site esconde os botões sem saldo)
let saldoCache = { em: 0, valor: 0n };
async function saldoPagador() {
  if (Date.now() - saldoCache.em > 60_000) {
    try { saldoCache = { em: Date.now(), valor: await leitor.getBalance({ address: conta.address }) }; } catch {}
  }
  return saldoCache.valor;
}

/** Situação da taxa grátis para uma conta (o site mostra quanto ainda pode). */
export async function situacaoTaxas(quem) {
  if (!taxasAtivo) return { ativo: false };
  // sem ETH para pelo menos umas operações, fica desligada para o site
  if ((await saldoPagador()) < 10n ** 12n) return { ativo: false, semSaldo: true, pagador: enderecoTaxas };
  const dia = hojeBrt();
  const q = quem && isAddress(quem, { strict: false }) ? quem.toLowerCase() : null;
  return {
    ativo: true,
    pagador: enderecoTaxas,
    enviosPorDia: cfg.enviosContaDia,
    saquesPorDia: cfg.saquesContaDia,
    enviosHoje: q ? qContaDia.get(dia, q, 'envio').n : 0,
    saquesHoje: q ? qContaDia.get(dia, q, 'saque').n : 0,
    prazoMaxS: cfg.prazoMaxS,
  };
}

/** Estado de uma transação paga pelo Grão. */
export async function situacaoTx(hash) {
  const t = qTx.get(String(hash).toLowerCase());
  if (!t) return null;
  if (t.estado === 'enviada') {
    const r = await leitor.getTransactionReceipt({ hash: t.tx }).catch(() => null);
    if (r) { t.estado = r.status === 'success' ? 'ok' : 'falhou'; atualizar.run((r.gasUsed * r.effectiveGasPrice).toString(), t.estado, t.tx); }
  }
  return t;
}

/** Saque sem taxa: manda sacar(conta, total, prova) pagando com a chave de taxas. */
export async function sacarSemTaxa(quem, ip) {
  return sacar(quem, ip, 'saque');
}

async function sacar(quem, ip, tipo, minimo = 0n) {
  if (!taxasAtivo) throw new Recusa('a taxa grátis não está ligada neste servidor', 503);
  if (!isAddress(quem || '', { strict: false })) throw new Recusa('endereço inválido');
  const q = quem.toLowerCase();
  return naFila(async () => {
    const p = await prova(q);
    if (!p || !p.prova) throw new Recusa('ainda não há GRAO confirmado no contrato para essa conta');
    const [ja, vigor] = await Promise.all([
      leitor.readContract({ ...c, functionName: 'sacado', args: [q] }),
      leitor.readContract({ ...c, functionName: 'registroEmVigor' }),
    ]);
    if (vigor[3].toLowerCase() !== String(p.raiz).toLowerCase()) throw new Recusa('um registro novo está saindo agora no contrato; tente de novo em um minuto', 409);
    if (BigInt(p.total) <= ja) throw new Recusa('nada novo para sacar: o que estava liberado já foi sacado');
    if (BigInt(p.total) - ja < minimo) throw new Recusa('abaixo do mínimo do saque automático');
    const args = [q, BigInt(p.total), p.prova];
    // simula antes: se a rede fosse recusar, não gasta taxa à toa
    const gas = await leitor.estimateContractGas({ ...c, functionName: 'sacar', args, account: conta });
    const previsto = await custoPrevisto(gas);
    await conferirLimites(tipo, q, ip, previsto);
    const hash = await escritor.writeContract({ ...c, functionName: 'sacar', args, gas: (gas * 13n) / 10n });
    inserir.run(hojeBrt(), tipo, q, null, (BigInt(p.total) - ja).toString(), ip || null, hash.toLowerCase(), previsto.toString(), 'enviada', null, Math.floor(Date.now() / 1000));
    console.log(`taxa: ${tipo === 'saque' ? 'saque sem taxa' : 'saque automático'} de ${q} (${formatUnits(BigInt(p.total) - ja, 18)} GRAO) ${hash}`);
    acompanhar(hash);
    return { tx: hash, valor: (BigInt(p.total) - ja).toString() };
  });
}

/**
 * Envio sem taxa. `permit` é a assinatura EIP-712 do permit (dono = de, gastador = chave de taxas,
 * valor exato, prazo); `assinatura` é a assinatura da mensagemEnvio(de, para, valor, prazo).
 * `cancela` ({ permit, prazo }) é uma segunda autorização, de valor ZERO e com o número seguinte: só é
 * usada se o envio falhar depois da autorização, para ela não ficar aberta (páginas antigas não mandam).
 */
export async function enviarSemTaxa({ de, para, valor, prazo, permit, assinatura, cancela }, ip) {
  if (!taxasAtivo) throw new Recusa('a taxa grátis não está ligada neste servidor', 503);
  if (!isAddress(de || '', { strict: false }) || !isAddress(para || '', { strict: false })) throw new Recusa('endereço inválido');
  const d = de.toLowerCase(), pa = para.toLowerCase();
  if (d === pa) throw new Recusa('o destino tem que ser outro endereço');
  if (pa === config.contrato || /^0x0{40}$/.test(pa)) throw new Recusa('esse destino queimaria o GRAO; escolha outro endereço');
  let v, prz;
  try { v = BigInt(valor); prz = BigInt(prazo); } catch { throw new Recusa('valor ou prazo inválido'); }
  const agora = BigInt(Math.floor(Date.now() / 1000));
  if (v <= 0n) throw new Recusa('o valor tem que ser maior que zero');
  if (prz <= agora + 30n || prz > agora + BigInt(cfg.prazoMaxS)) throw new Recusa('a assinatura venceu ou tem prazo longo demais; tente de novo');
  if (!/^0x[0-9a-fA-F]{130}$/.test(permit || '') || !/^0x[0-9a-fA-F]{130}$/.test(assinatura || '')) throw new Recusa('assinatura inválida');

  let prazoCancela = 0n;
  if (cancela) {
    try { prazoCancela = BigInt(cancela.prazo); } catch { throw new Recusa('valor ou prazo inválido'); }
    if (prazoCancela < prz || prazoCancela > agora + 25n * 3600n || !/^0x[0-9a-fA-F]{130}$/.test(cancela.permit || '')) throw new Recusa('assinatura inválida');
  }

  return naFila(async () => {
    const [saldo, nonce] = await Promise.all([
      leitor.readContract({ ...c, functionName: 'balanceOf', args: [d] }),
      leitor.readContract({ ...c, functionName: 'nonces', args: [d] }),
    ]);
    if (saldo < v) throw new Recusa('saldo de GRAO insuficiente nessa carteira');
    const okPedido = await verifyMessage({ address: d, message: mensagemEnvio(d, pa, v.toString(), prz.toString()), signature: assinatura }).catch(() => false);
    if (!okPedido) throw new Recusa('a assinatura do pedido não confere', 403);
    if (!await permitConfere(d, v, nonce, prz, permit)) throw new Recusa('a autorização (permit) não confere', 403);
    if (cancela && !await permitConfere(d, 0n, nonce + 1n, prazoCancela, cancela.permit)) throw new Recusa('a autorização (permit) não confere', 403);
    const argsPermit = argumentosPermit(d, v, prz, permit);
    const gasPermit = await leitor.estimateContractGas({ ...c, functionName: 'permit', args: argsPermit, account: conta });
    const gasEnvio = 90_000n; // transferFrom de ERC-20: ~35 mil; folga para conta nova
    const previsto = await custoPrevisto(gasPermit + gasEnvio);
    await conferirLimites('envio', d, ip, previsto);

    const pedido = JSON.stringify({ mensagem: mensagemEnvio(d, pa, v.toString(), prz.toString()), assinatura, permit });
    const quando = Math.floor(Date.now() / 1000);
    const hPermit = await escritor.writeContract({ ...c, functionName: 'permit', args: argsPermit, gas: (gasPermit * 13n) / 10n });
    inserir.run(hojeBrt(), 'permit', d, pa, v.toString(), ip || null, hPermit.toLowerCase(), ((previsto * gasPermit) / (gasPermit + gasEnvio)).toString(), 'enviada', cancela ? JSON.stringify({ prazo: prazoCancela.toString(), permit: cancela.permit }) : null, quando);
    const rp = await leitor.waitForTransactionReceipt({ hash: hPermit, timeout: 120_000 });
    atualizar.run((rp.gasUsed * rp.effectiveGasPrice).toString(), rp.status === 'success' ? 'ok' : 'falhou', hPermit.toLowerCase());
    if (rp.status !== 'success') throw new Recusa('a rede recusou a autorização; nada foi enviado', 502);
    let hEnvio;
    try { hEnvio = await escritor.writeContract({ ...c, functionName: 'transferFrom', args: [d, pa, v], gas: gasEnvio }); } catch (e) {
      console.error(`taxa: a autorização de ${d} saiu, mas o envio não:`, e.shortMessage || e.message);
      varrerEm(3000);
      throw new Recusa('a rede não aceitou o envio; confira o saldo antes de tentar de novo', 502);
    }
    inserir.run(hojeBrt(), 'envio', d, pa, v.toString(), ip || null, hEnvio.toLowerCase(), ((previsto * gasEnvio) / (gasPermit + gasEnvio)).toString(), 'enviada', pedido, quando);
    console.log(`taxa: envio sem taxa ${formatUnits(v, 18)} GRAO de ${d} para ${pa} ${hEnvio}`);
    acompanhar(hEnvio);
    return { tx: hEnvio, txAutorizacao: hPermit };
  });
}

const permitConfere = (de, valor, nonce, prazo, signature) => verifyTypedData({
  address: de,
  domain: { name: 'Grão', version: '1', chainId: config.chainId, verifyingContract: config.contrato },
  types: { Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] },
  primaryType: 'Permit',
  message: { owner: de, spender: conta.address, value: valor, nonce, deadline: prazo },
  signature,
}).catch(() => false);
function argumentosPermit(de, valor, prazo, assinatura) {
  const s = parseSignature(assinatura);
  return [de, conta.address, valor, prazo, Number(s.v ?? (s.yParity + 27n)), s.r, s.s];
}

// Autorização que sobrou: se o envio falhou depois do permit, a chave de taxas ainda poderia mover aquele
// valor. Aqui ela é zerada com o cancelamento que a própria pessoa já assinou junto com o envio.
const qSobras = db.prepare(`SELECT id, conta, quando, pedido,
    (SELECT estado FROM taxas e WHERE e.tipo = 'envio' AND e.conta = p.conta AND e.quando = p.quando) envio
  FROM taxas p WHERE tipo = 'permit' AND pedido IS NOT NULL`);
const resolvida = db.prepare('UPDATE taxas SET pedido = NULL WHERE id = ?');
export async function limparAutorizacoes() {
  if (!taxasAtivo || !qSobras.all().length) return;
  await naFila(async () => {
    for (const p of qSobras.all()) {
      const agora = Math.floor(Date.now() / 1000), { prazo, permit } = JSON.parse(p.pedido);
      if (p.envio === 'ok' || Number(prazo) < agora) { resolvida.run(p.id); continue; }
      if (p.envio === 'enviada' && agora - p.quando < 300) continue; // ainda esperando a rede
      try {
        const resta = await leitor.readContract({ ...c, functionName: 'allowance', args: [p.conta, conta.address] });
        // a RPC pode responder um pouco atrasada: "zero" só vale como resposta final depois de 5 minutos
        if (resta === 0n) { if (agora - p.quando > 300) resolvida.run(p.id); continue; }
        const args = argumentosPermit(p.conta, 0n, BigInt(prazo), permit);
        const gas = await leitor.estimateContractGas({ ...c, functionName: 'permit', args, account: conta });
        const h = await escritor.writeContract({ ...c, functionName: 'permit', args, gas: (gas * 13n) / 10n });
        inserir.run(hojeBrt(), 'cancela', p.conta, null, resta.toString(), null, h.toLowerCase(), (await custoPrevisto(gas)).toString(), 'enviada', null, agora);
        const r = await leitor.waitForTransactionReceipt({ hash: h, timeout: 120_000 });
        atualizar.run((r.gasUsed * r.effectiveGasPrice).toString(), r.status === 'success' ? 'ok' : 'falhou', h.toLowerCase());
        if (r.status === 'success') { resolvida.run(p.id); console.log(`taxa: autorização de ${p.conta} que tinha sobrado foi zerada ${h}`); }
      } catch (e) { console.error(`taxa: não deu para zerar a autorização de ${p.conta}:`, e.shortMessage || e.message); }
    }
  });
}
const varrerEm = (ms) => { setTimeout(() => limparAutorizacoes().catch((e) => console.error('taxa:', e.message)), ms).unref(); };

// ---------------------------------------------------------- queima sem taxa (Fazenda e Cápsula)
const ORACULO_L1 = '0x420000000000000000000000000000000000000F'; // na Base, a taxa tem uma parte da rede principal
async function taxaL1(bruta) {
  if (![8453, 84532].includes(config.chainId)) return 0n;
  return leitor.readContract({ address: ORACULO_L1, abi: parseAbi(['function getL1Fee(bytes) view returns (uint256)']), functionName: 'getL1Fee', args: [bruta] });
}
function valorDaQueima(ref, valor) {
  if (!/^0x[0-9a-f]{64}$/.test(ref || '') || !refConhecida(ref)) throw new Recusa('pedido de pagamento desconhecido', 404);
  if (!/^[1-9]\d{0,8}$/.test(String(valor))) throw new Recusa('valor inválido');
  return BigInt(valor) * 10n ** 18n;
}
const precoDoGas = async () => { const f = await leitor.estimateFeesPerGas(); return { maxFeePerGas: f.maxFeePerGas * 2n, maxPriorityFeePerGas: f.maxPriorityFeePerGas }; };

/** O que a página precisa para montar e assinar a queima de `valor` GRAO inteiros para `ref`. */
export async function prepararQueima({ conta: quem, ref, valor }) {
  if (!taxasAtivo) throw new Recusa('a taxa grátis não está ligada neste servidor', 503);
  if (!isAddress(quem || '', { strict: false })) throw new Recusa('endereço inválido');
  const v = valorDaQueima(ref, valor), q = quem.toLowerCase();
  if (await leitor.readContract({ ...c, functionName: 'balanceOf', args: [q] }) < v) throw new Recusa('saldo de GRAO insuficiente nessa carteira');
  const [nonce, gas, preco] = await Promise.all([
    leitor.getTransactionCount({ address: q, blockTag: 'pending' }),
    leitor.estimateGas({ account: q, to: config.contrato, data: dadosDaQueima(ref, v) }),
    precoDoGas(),
  ]);
  return { chainId: config.chainId, contrato: config.contrato, nonce, gas: ((gas * 13n) / 10n).toString(), maxFeePerGas: preco.maxFeePerGas.toString(), maxPriorityFeePerGas: preco.maxPriorityFeePerGas.toString() };
}

/**
 * Recebe a queima já assinada pela dona do GRAO, confere tudo, manda o ETH que falta e põe a transação
 * dela na rede. Só passa uma queima de 100% para um pedido criado por este servidor: nada mais.
 */
export async function mandarQueima({ bruta, ref, valor }, ip) {
  if (!taxasAtivo) throw new Recusa('a taxa grátis não está ligada neste servidor', 503);
  const v = valorDaQueima(ref, valor);
  if (!/^0x02[0-9a-f]{100,1200}$/.test(bruta || '')) throw new Recusa('transação inválida');
  let tx, de;
  try { tx = parseTransaction(bruta); de = (await recoverTransactionAddress({ serializedTransaction: bruta })).toLowerCase(); } catch { throw new Recusa('transação inválida'); }
  if (tx.chainId !== config.chainId || tx.to?.toLowerCase() !== config.contrato.toLowerCase() || (tx.value ?? 0n) !== 0n || tx.accessList?.length || tx.data !== dadosDaQueima(ref, v)) throw new Recusa('essa transação não é a queima combinada', 403);
  if (de === conta.address.toLowerCase()) throw new Recusa('transação inválida');
  return naFila(async () => {
    const [saldo, nonce, preco, eth, l1] = await Promise.all([
      leitor.readContract({ ...c, functionName: 'balanceOf', args: [de] }),
      leitor.getTransactionCount({ address: de, blockTag: 'pending' }),
      precoDoGas(), leitor.getBalance({ address: de }), taxaL1(bruta),
    ]);
    if (saldo < v) throw new Recusa('saldo de GRAO insuficiente nessa carteira');
    if ((tx.nonce ?? 0) !== nonce) throw new Recusa('esse pagamento já foi enviado ou ficou velho; tente de novo', 409);
    // o preço assinado tem que servir para agora, sem exagero (senão sobraria ETH demais na carteira)
    if (tx.maxFeePerGas < preco.maxFeePerGas / 2n || tx.maxFeePerGas > preco.maxFeePerGas * 2n) throw new Recusa('a taxa da rede mudou; tente de novo', 409);
    const gas = await leitor.estimateGas({ account: de, to: tx.to, data: tx.data }); // simula: se fosse falhar, para aqui
    if (tx.gas < gas || tx.gas > gas * 2n) throw new Recusa('a taxa da rede mudou; tente de novo', 409);
    const falta = tx.gas * tx.maxFeePerGas + l1 * 2n - eth;
    if (falta > 0n) {
      if (falta > cfg.queimaMaxWei) throw new Recusa('a taxa da rede está alta demais agora; tente mais tarde', 503);
      const gasEth = await leitor.estimateGas({ account: conta.address, to: de, value: falta });
      if (gasEth > 60_000n) throw new Recusa('essa carteira não pode usar a taxa grátis; pague pela sua própria carteira');
      const previsto = falta + await custoPrevisto(gasEth);
      await conferirLimites('queima', de, ip, previsto);
      const h = await escritor.sendTransaction({ to: de, value: falta, gas: (gasEth * 12n) / 10n });
      inserir.run(hojeBrt(), 'queima', de, null, v.toString(), ip || null, h.toLowerCase(), previsto.toString(), 'enviada', JSON.stringify({ ref, queima: keccak256(bruta) }), Math.floor(Date.now() / 1000));
      const r = await leitor.waitForTransactionReceipt({ hash: h, timeout: 60_000, pollingInterval: 1000 });
      atualizar.run((falta + r.gasUsed * r.effectiveGasPrice).toString(), r.status === 'success' ? 'ok' : 'falhou', h.toLowerCase());
      leitor.getBalance({ address: conta.address }).then((s) => avisarSaldo(s)).catch(() => {});
      if (r.status !== 'success') throw new Recusa('a rede recusou; nada foi queimado, tente de novo', 502);
    }
    // a rede pode levar um instante para enxergar o ETH que acabou de chegar
    const hash = keccak256(bruta);
    for (let i = 0; ; i++) {
      try { await leitor.sendRawTransaction({ serializedTransaction: bruta }); break; } catch (e) {
        if (/already known|already imported/i.test(e.details || e.message)) break;
        if (i >= 5) throw e;
        await new Promise((ok) => setTimeout(ok, 1000));
      }
    }
    console.log(`taxa: queima sem taxa de ${formatUnits(v, 18)} GRAO por ${de} ${hash}`);
    const r = await leitor.waitForTransactionReceipt({ hash, timeout: 60_000, pollingInterval: 1000 }).catch(() => null);
    if (r && r.status !== 'success') throw new Recusa('a rede recusou; nada foi queimado, tente de novo', 502);
    return { tx: hash, confirmada: Boolean(r) };
  });
}

/** Saldo de uma carteira na rede (para a carteira do navegador, que não tem RPC própria). */
export async function saldoNaRede(quem) {
  const q = quem.toLowerCase();
  const [grao, eth, sacado, nonce] = await Promise.all([
    leitor.readContract({ ...c, functionName: 'balanceOf', args: [q] }),
    leitor.getBalance({ address: q }),
    leitor.readContract({ ...c, functionName: 'sacado', args: [q] }),
    leitor.readContract({ ...c, functionName: 'nonces', args: [q] }),
  ]);
  // nonce: o número que a próxima autorização (permit) dessa carteira tem que usar
  return { conta: q, grao: grao.toString(), eth: eth.toString(), sacado: sacado.toString(), nonce: nonce.toString() };
}

// ------------------------------------------------------------ saque automático
// Quem liga recebe o GRAO sozinho: quando um registro novo passa a valer, o servidor saca (pagando a
// taxa) para cada conta ligada que tenha pelo menos cfg.autoMinimo disponível. O GRAO vai sempre para
// a própria conta (regra do contrato). Ligar e desligar exige a assinatura dessa conta, com a hora do
// pedido: vale por 10 minutos e precisa ser mais nova que a última aceita (não dá para repetir).
db.exec(`CREATE TABLE IF NOT EXISTS saque_auto (
  conta TEXT PRIMARY KEY,
  ligado INTEGER NOT NULL,
  quando INTEGER NOT NULL,    -- hora assinada no pedido (segundos)
  assinatura TEXT NOT NULL,
  mudou_em INTEGER NOT NULL
)`);
const qAuto = db.prepare('SELECT ligado, quando FROM saque_auto WHERE conta = ?');
const gravarAuto = db.prepare(`INSERT INTO saque_auto (conta, ligado, quando, assinatura, mudou_em) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(conta) DO UPDATE SET ligado = excluded.ligado, quando = excluded.quando, assinatura = excluded.assinatura, mudou_em = excluded.mudou_em`);
const qLigados = db.prepare('SELECT conta FROM saque_auto WHERE ligado = 1 ORDER BY mudou_em');

/** Mensagem que a conta assina para ligar ou desligar o saque automático. */
export function mensagemSaqueAuto(conta, ligar, quando) {
  return `Grão: ${ligar ? 'ligar' : 'desligar'} o saque automático de ${conta.toLowerCase()} (pedido ${quando})`;
}

export function situacaoSaqueAuto(quem) {
  const q = isAddress(quem || '', { strict: false }) ? quem.toLowerCase() : null;
  const r = q ? qAuto.get(q) : null;
  return { ligado: Boolean(r?.ligado), minimo: cfg.autoMinimo.toString(), ativo: taxasAtivo };
}

export async function mudarSaqueAuto({ conta: quem, ligar, quando, assinatura }) {
  if (!taxasAtivo) throw new Recusa('a taxa grátis não está ligada neste servidor', 503);
  if (!isAddress(quem || '', { strict: false })) throw new Recusa('endereço inválido');
  if (typeof ligar !== 'boolean') throw new Recusa('pedido inválido');
  const q = quem.toLowerCase();
  const qd = Number(quando);
  const agora = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(qd) || Math.abs(agora - qd) > 600) throw new Recusa('a assinatura venceu; tente de novo');
  if (!/^0x[0-9a-fA-F]{130}$/.test(assinatura || '')) throw new Recusa('assinatura inválida');
  const antes = qAuto.get(q);
  if (antes && qd <= antes.quando) throw new Recusa('pedido repetido ou antigo; tente de novo', 409);
  const ok = await verifyMessage({ address: q, message: mensagemSaqueAuto(q, ligar, qd), signature: assinatura }).catch(() => false);
  if (!ok) throw new Recusa('a assinatura não é dessa carteira', 403);
  gravarAuto.run(q, ligar ? 1 : 0, qd, assinatura, agora);
  console.log(`saque automático ${ligar ? 'ligado' : 'desligado'} para ${q}`);
  return situacaoSaqueAuto(q);
}

let autoRodando = false;
/** Chamado a cada 30 s: quando o registro em vigor muda, saca para as contas ligadas. */
export async function rodarSaquesAuto() {
  if (!taxasAtivo || autoRodando) return 0;
  const e = ultimaEpoca();
  if (!e) return 0;
  const feito = Number(lerEstado('saque_auto_registro', '0'));
  if (e.numero <= feito) return 0;
  autoRodando = true;
  let n = 0;
  try {
    for (const { conta: q } of qLigados.all()) {
      if (ultimaEpoca()?.numero !== e.numero) return n; // saiu outro registro no meio: a próxima rodada cuida
      try {
        await sacar(q, null, 'saque-auto', cfg.autoMinimo);
        n++;
      } catch (err) {
        if (err.status === 409) return n; // registro novo saindo na rede: tenta de novo na próxima rodada
        if (!(err instanceof Recusa) || err.status === 429 || err.status === 503) console.log(`saque automático de ${q} não saiu: ${err.shortMessage || err.message}`);
      }
    }
    gravarEstado('saque_auto_registro', String(e.numero));
    if (n) console.log(`saque automático: ${n} saque(s) depois do registro ${e.numero}`);
    return n;
  } finally { autoRodando = false; }
}
