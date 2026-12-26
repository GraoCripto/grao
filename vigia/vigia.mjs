// Vigia do contrato do Grão (auditoria de 04/12/2026, item A1). Roda num container separado do
// servidor e avisa pelo ntfy quando acontece algo que o servidor não fez ou que não bate com o banco.
// Contrato versão 4: o vigia tem a chave do GUARDIÃO (que só consegue cancelar propostas e suspender o
// publicador, nunca mexer em saldo) e CANCELA SOZINHO um registro falso. Sem a chave, só avisa.
//   - troca de publicador, de dono, de guardião, de cossignatário, dono proposto ou renúncia;
//   - registro PROPOSTO (contrato versão 3) que não corresponde a um arquivo público do servidor com a
//     mesma raiz, blocos, total, hash do bloco e transação, ou com mais blocos do que o servidor minerou.
//     O registro proposto só vale depois da espera (500 blocos): o vigia cancela sozinho; se não
//     conseguir, o alerta se repete a cada hora até ele ser cancelado, com o link para cancelar;
//   - cancelamento de registro e registro suspeito que chegou a valer;
//   - saque acima do saldo da conta no registro público;
//   - pouco ETH no publicador (os registros param);
//   - servidor sem responder;
//   - vigia de fora (vigia-fora/, no GitHub) sem dar sinal. Os dois se vigiam: este grava BATIDA, que o
//     nginx mostra em /vigia.json, e o de fora avisa se ela envelhecer.
// Lê a rede por uma RPC pública e o servidor pela API local e pelos arquivos de registro (só leitura).
import fs from 'node:fs';
import path from 'node:path';
import { createPublicClient, createWalletClient, http, parseAbi, parseAbiItem, formatEther, getAddress, BaseError } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';

const env = process.env;
const CONTRATO = getAddress(env.CONTRATO);
const DONO = getAddress(env.DONO_ESPERADO);
const PUBLICADOR = getAddress(env.PUBLICADOR_ESPERADO);
const GUARDIAO = env.GUARDIAO_ESPERADO ? getAddress(env.GUARDIAO_ESPERADO) : null;
const EXPLORADOR = env.EXPLORADOR || 'https://basescan.org';
const LINK_CANCELAR = `${EXPLORADOR}/address/${CONTRATO}#writeContract`;
const REPETIR_SUSPEITA_S = Number(env.REPETIR_SUSPEITA_S || 3600); // registro suspeito esperando: avisa de hora em hora
const API = env.API || 'http://127.0.0.1:3040';
const NTFY = env.NTFY;
const REGISTROS = env.REGISTROS || '/registros';
const ESTADO = env.ESTADO || '/dados/estado.json';
const INTERVALO_S = Number(env.INTERVALO_S || 60);
const ETH_MINIMO = Number(env.ETH_MINIMO || 0.0002);
const ESPERA_REGISTRO_S = Number(env.ESPERA_REGISTRO_S || 10 * 60); // tempo para o arquivo público aparecer depois do evento
const REPETIR_ALERTA_S = 6 * 3600; // alerta de situação que continua: repete a cada 6 h
const LOTE_BLOCOS = 2000n;
// sem estado guardado, volta uns 13 h na rede: pega tudo o que ainda pode estar esperando na fila (8 h 20)
const VOLTAR_BLOCOS = BigInt(env.VOLTAR_BLOCOS || 250_000);
const BATIDA = env.BATIDA || ''; // arquivo do sinal de vida
const FORA_URL = env.FORA_URL || ''; // estado público do vigia de fora
const FORA_PARADO_S = Number(env.FORA_PARADO_S || 3 * 3600);

const rede = createPublicClient({ transport: http(env.RPC, { timeout: 20_000, retryCount: 2 }) });
// chave do guardião (arquivo montado só leitura). Sem ela o vigia só avisa.
const contaGuardiao = env.CHAVE_GUARDIAO && fs.existsSync(env.CHAVE_GUARDIAO)
  ? privateKeyToAccount(fs.readFileSync(env.CHAVE_GUARDIAO, 'utf8').trim())
  : null;
const carteiraGuardiao = contaGuardiao ? createWalletClient({ transport: http(env.RPC, { timeout: 30_000, retryCount: 1 }), account: contaGuardiao }) : null;
const ETH_MINIMO_GUARDIAO = Number(env.ETH_MINIMO_GUARDIAO || 0.00005);
const abi = parseAbi([
  'function dono() view returns (address)',
  'function donoPendente() view returns (address)',
  'function publicador() view returns (address)',
  'function blocos() view returns (uint64)',
  'function epoca() view returns (uint64)',
  'function raiz() view returns (bytes32)',
  'function guardiao() view returns (address)',
  'function cossignatario() view returns (address)',
  'function registroEmVigor() view returns (uint64 epoca_, uint64 blocos_, uint256 distribuido_, bytes32 raiz_, bytes32 hashBloco_)',
  'function fila() view returns (uint64 emVigor, uint64 ultima)',
  'function propostas(uint64) view returns (uint64 blocos, uint64 propostaEm, uint64 validaEm, uint256 distribuido, bytes32 raiz, bytes32 hashBloco)',
  'function cancelarDesde(uint64 n)',
  'function suspenderPublicador()',
  'error NaoAutorizado()',
  'error NadaACancelar()',
]);
const eventos = [
  parseAbiItem('event Proposto(uint64 indexed epoca, uint64 blocos, uint256 distribuido, bytes32 raiz, bytes32 hashBloco, uint64 validaEm)'),
  parseAbiItem('event Cancelado(uint64 indexed epoca, bytes32 raiz, address por)'),
  parseAbiItem('event Publicado(uint64 indexed epoca, uint64 blocos, uint256 distribuido, bytes32 raiz, bytes32 hashBloco)'),
  parseAbiItem('event GuardiaoTrocado(address indexed guardiao)'),
  parseAbiItem('event CossignatarioTrocado(address indexed cossignatario)'),
  parseAbiItem('event Sacado(address indexed conta, uint256 valor, uint256 total)'),
  parseAbiItem('event PublicadorTrocado(address indexed publicador)'),
  parseAbiItem('event DonoTrocado(address indexed dono)'),
  parseAbiItem('event DonoProposto(address indexed novo)'),
];
const ler = (f, args) => rede.readContract({ address: CONTRATO, abi, functionName: f, args });

/** Manda uma transação do guardião (simula antes). Devolve o hash ou lança o motivo. */
async function comoGuardiao(functionName, args = []) {
  const { request } = await rede.simulateContract({ address: CONTRATO, abi, functionName, args, account: contaGuardiao });
  const hash = await carteiraGuardiao.writeContract({ ...request, chain: null });
  const r = await rede.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== 'success') throw new Error(`a transação ${hash} reverteu`);
  return hash;
}
const motivo = (e) => (e instanceof BaseError ? (e.walk((x) => x.data?.errorName)?.data?.errorName || e.shortMessage) : e.message);

/**
 * Cancela sozinho a proposta suspeita p (e as que vieram depois dela, como o contrato faz) e, se a
 * suspeita é certa, suspende o publicador. Só cancela se a MESMA proposta (número e raiz) ainda está
 * esperando na fila. Devolve true se cancelou (ou se ela já não estava lá).
 */
async function cancelarSozinho(p, certeza) {
  if (!carteiraGuardiao) return false;
  try {
    const [emVigor, ultima] = await ler('fila');
    if (p.epoca <= Number(emVigor) || p.epoca > Number(ultima)) return false; // já valeu ou já saiu da fila
    const naFila = await ler('propostas', [BigInt(p.epoca)]);
    if (naFila[4].toLowerCase() !== p.raiz.toLowerCase()) return true; // já foi cancelada (e o número reaproveitado)
    // um segundo registro suspeito em 24 h depois de um cancelamento automático: é ladrão, não queda do servidor
    const reincidente = (est.cancelamentosAuto || []).some((t) => agora() - t < 86400);
    if (reincidente) certeza = true;
    const tx = await comoGuardiao('cancelarDesde', [BigInt(p.epoca)]);
    p.canceladaPeloVigia = tx;
    est.cancelamentosAuto = [...(est.cancelamentosAuto || []).filter((t) => agora() - t < 86400), agora()];
    console.log(`CANCELEI sozinho o registro ${p.epoca} (raiz ${p.raiz}): tx ${tx}`);
    let suspenso = '';
    if (certeza) {
      try {
        const tx2 = await comoGuardiao('suspenderPublicador');
        suspenso = ` e SUSPENDI o publicador (tx ${tx2}): os registros param até você pôr um publicador novo pela MetaMask (trocarPublicador)`;
        console.log(`SUSPENDI o publicador: tx ${tx2}`);
      } catch (e) { suspenso = ` (não consegui suspender o publicador: ${motivo(e)}; troque o publicador pela MetaMask)`; }
    }
    await alertar('auto:' + p.tx, 'registro falso CANCELADO pelo vigia',
      `o registro ${p.epoca} (tx ${p.tx}) não conferia com o servidor. O vigia cancelou sozinho (tx ${tx})${suspenso}. Ninguém perdeu nada. Me chame para ver de onde veio.`, 'urgent', 86400);
    return true;
  } catch (e) {
    console.error(`não consegui cancelar sozinho o registro ${p.epoca}:`, motivo(e));
    return false;
  }
}

// ---- estado persistente (último bloco lido, publicações esperando conferência, alertas enviados)
let est = { ultimoBloco: null, pendentes: [], propostas: [], alertas: {}, falhasApi: 0 };
try { est = { ...est, ...JSON.parse(fs.readFileSync(ESTADO, 'utf8')) }; } catch (e) { console.error('começando sem estado guardado:', e.message); }
const salvar = () => { fs.writeFileSync(ESTADO + '.tmp', JSON.stringify(est, null, 1)); fs.renameSync(ESTADO + '.tmp', ESTADO); };
const agora = () => Math.floor(Date.now() / 1000);

async function alertar(chave, titulo, texto, prioridade = 'high', repetirS = REPETIR_ALERTA_S) {
  const antes = est.alertas[chave];
  if (antes && agora() - antes < repetirS) return;
  est.alertas[chave] = agora();
  console.log(`ALERTA [${prioridade}] ${titulo}: ${texto}`);
  if (!NTFY) return;
  try {
    const r = await fetch(NTFY, { method: 'POST', body: texto, headers: { Title: `Grao: ${titulo}`, Priority: prioridade, Tags: 'warning' }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error('HTTP ' + r.status); // recusado não conta como avisado: tenta de novo na próxima rodada
  } catch (e) { console.error('ntfy falhou:', e.message); delete est.alertas[chave]; }
}
const resolvido = (chave) => { delete est.alertas[chave]; };

function registro(n) {
  try { return JSON.parse(fs.readFileSync(path.join(REGISTROS, n === 'ultimo' ? 'ultimo.json' : `${n}.json`), 'utf8')); } catch { return null; }
}

async function estadoServidor() {
  try {
    const r = await fetch(API + '/api/estado', { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const e = await r.json();
    est.falhasApi = 0; resolvido('api');
    return e;
  } catch (e) {
    est.falhasApi++;
    if (est.falhasApi >= 5) await alertar('api', 'servidor sem responder', `${est.falhasApi} tentativas seguidas falharam (${e.message}). Ver docker logs grao-servidor.`);
    return null;
  }
}

/** Confere um registro proposto com o arquivo público do mesmo número. Devolve true (ok), texto (errado) ou null (ainda sem arquivo). */
function conferirPublicado(p, blocosServidor) {
  if (blocosServidor !== null && p.blocos > blocosServidor) {
    return `o registro ${p.epoca} diz ${p.blocos} blocos, mas o servidor só minerou ${blocosServidor}`;
  }
  const r = registro(p.epoca);
  if (!r) return null;
  const dif = [];
  if (r.raiz.toLowerCase() !== p.raiz.toLowerCase()) dif.push('raiz');
  if (Number(r.blocos) !== p.blocos) dif.push('blocos');
  if (String(r.distribuido) !== p.distribuido) dif.push('total');
  if ((r.hashBloco || '').toLowerCase() !== p.hashBloco.toLowerCase()) dif.push('hash do bloco');
  if ((r.tx || '').toLowerCase() !== p.tx.toLowerCase()) dif.push('transação');
  return dif.length ? `o registro ${p.epoca} na rede difere do arquivo do servidor em: ${dif.join(', ')} (tx ${p.tx})` : true;
}

async function rodada() {
  const servidor = await estadoServidor();
  const blocosServidor = servidor ? Number(servidor.blocos) : null;

  // 1) quem manda no contrato
  const [dono, pendente, publicador, vig, guardiao, cossig] = await Promise.all([ler('dono'), ler('donoPendente'), ler('publicador'), ler('registroEmVigor'), ler('guardiao'), ler('cossignatario')]);
  const [epocaEmVigor, blocosRede, , raizRede] = vig;
  if (GUARDIAO && getAddress(guardiao) !== GUARDIAO) await alertar('guardiao', 'GUARDIÃO MUDOU', `guardião agora é ${guardiao} (esperado ${GUARDIAO}).`, 'urgent');
  if (BigInt(cossig) !== 0n) await alertar('cossig:' + cossig, 'cossignatário ligado', `cossignatario = ${cossig}. Se não foi você, troque o publicador e o cossignatário.`, 'high');
  if (getAddress(dono) !== DONO) await alertar('dono', 'DONO DO CONTRATO MUDOU', `dono agora é ${dono} (esperado ${DONO}).`, 'urgent');
  if (BigInt(pendente) !== 0n) await alertar('pendente:' + pendente, 'troca de dono proposta', `donoPendente = ${pendente}. Se não foi você, troque o publicador e não aceite.`, 'urgent');
  if (getAddress(publicador) !== PUBLICADOR) await alertar('publicador', 'PUBLICADOR MUDOU', `publicador agora é ${publicador} (esperado ${PUBLICADOR}).`, 'urgent');
  if (blocosServidor !== null && Number(blocosRede) > blocosServidor) {
    await alertar('blocos', 'REGISTRO COM BLOCOS A MAIS', `o contrato diz ${blocosRede} blocos e o servidor só minerou ${blocosServidor}. Possível chave do publicador vazada: troque o publicador pela MetaMask.`, 'urgent');
  }

  // 2) eventos novos
  const fim = await rede.getBlockNumber();
  if (est.ultimoBloco === null) est.ultimoBloco = (fim > VOLTAR_BLOCOS ? fim - VOLTAR_BLOCOS : 0n).toString();
  let de = BigInt(est.ultimoBloco) + 1n;
  let lote = LOTE_BLOCOS;
  while (de <= fim) {
    const ate = de + lote - 1n < fim ? de + lote - 1n : fim;
    let logs;
    try {
      logs = await rede.getLogs({ address: CONTRATO, events: eventos, fromBlock: de, toBlock: ate });
    } catch (e) {
      if (lote <= 50n) throw e;
      lote /= 4n; // a RPC recusou o intervalo (algumas só aceitam 200 blocos): pede pedaços menores
      continue;
    }
    for (const l of logs) {
      const a = l.args;
      if (l.eventName === 'Proposto') {
        est.propostas.push({ epoca: Number(a.epoca), blocos: Number(a.blocos), distribuido: a.distribuido.toString(), raiz: a.raiz, hashBloco: a.hashBloco, tx: l.transactionHash, validaEm: Number(a.validaEm), visto: agora(), situacao: 'conferindo' });
        console.log(`Proposto ${a.epoca}: ${a.blocos} blocos, ${formatEther(a.distribuido)} GRAO, vale em ${new Date(Number(a.validaEm) * 1000).toISOString()}, tx ${l.transactionHash}`);
      } else if (l.eventName === 'Cancelado') {
        const p = est.propostas.find((x) => x.epoca === Number(a.epoca) && x.raiz.toLowerCase() === a.raiz.toLowerCase() && x.situacao !== 'cancelado');
        const antes = p?.situacao;
        if (p) { p.situacao = 'cancelado'; resolvido('proposto:' + p.tx); }
        if (antes === 'ok') await alertar('cancelado:' + l.transactionHash, 'registro do servidor CANCELADO', `o registro ${a.epoca} (que conferia com o servidor) foi cancelado por ${a.por}. Se não foi você, o guardião ou o dono pode estar nas mãos de outra pessoa. O servidor propõe de novo sozinho.`, 'high');
        else await alertar('cancelado:' + l.transactionHash, 'registro cancelado', `o registro ${a.epoca} (raiz ${a.raiz}) foi cancelado por ${a.por}. Nada dele vai valer.`, 'default');
      } else if (l.eventName === 'Publicado') {
        const p = est.propostas.find((x) => x.raiz.toLowerCase() === a.raiz.toLowerCase() && x.situacao !== 'cancelado');
        if (p?.situacao === 'suspeito') await alertar('valeu:' + p.tx, 'REGISTRO SUSPEITO PASSOU A VALER', `o registro ${a.epoca} (raiz ${a.raiz}, proposto na tx ${p.tx}) não conferia com o servidor e passou a valer. Troque o publicador pela MetaMask JÁ e avise os mineradores.`, 'urgent', 600);
        console.log(`Publicado ${a.epoca} (passou a valer): ${a.blocos} blocos, tx ${l.transactionHash}`);
      } else if (l.eventName === 'Sacado') {
        const r = registro('ultimo');
        const folha = r?.saldos.find((s) => s[0] === a.conta.toLowerCase());
        if (r && (!folha || BigInt(folha[1]) < a.total)) {
          await alertar('saque:' + l.transactionHash, 'SAQUE ACIMA DO REGISTRO', `${a.conta} sacou ${formatEther(a.valor)} (total ${formatEther(a.total)}), mas o registro ${r.registro} do servidor dá ${folha ? formatEther(BigInt(folha[1])) : 'nada'}. tx ${l.transactionHash}`, 'urgent');
        }
      } else {
        const quem = a.publicador || a.dono || a.novo;
        if (l.eventName === 'PublicadorTrocado' && BigInt(quem) === 0n && (est.cancelamentosAuto || []).some((t) => agora() - t < 3600)) {
          await alertar(`${l.eventName}:${l.transactionHash}`, 'publicador suspenso pelo vigia', `foi o próprio vigia, depois de cancelar um registro falso (tx ${l.transactionHash}). Os registros param até você pôr um publicador novo pela MetaMask (trocarPublicador). Me chame.`, 'high');
          continue;
        }
        await alertar(`${l.eventName}:${l.transactionHash}`, `evento ${l.eventName}`, `${l.eventName}(${quem}) na tx ${l.transactionHash}. Se não foi você, aja já.`, 'urgent');
      }
    }
    est.ultimoBloco = ate.toString();
    de = ate + 1n;
  }

  // 3) cada registro proposto tem que bater com o arquivo público do servidor; o suspeito é avisado de
  //    hora em hora até ser cancelado (ou até valer, que vira outro alerta)
  for (const p of est.propostas) {
    if (p.situacao === 'cancelado' || p.situacao === 'ok') continue;
    const r = conferirPublicado(p, blocosServidor);
    if (r === true) { p.situacao = 'ok'; resolvido('proposto:' + p.tx); console.log(`registro ${p.epoca} proposto confere com o servidor`); continue; }
    if (r === null && p.situacao === 'conferindo' && agora() - p.visto < ESPERA_REGISTRO_S) continue;
    p.situacao = 'suspeito';
    if (agora() >= p.validaEm) continue; // já valeu: o alerta é o do Publicado
    // certeza = o arquivo do servidor diz outra coisa (ou blocos a mais). Sem arquivo pode ser o nosso
    // servidor que caiu no meio: aí só cancela (o servidor propõe de novo), sem suspender o publicador.
    if (await cancelarSozinho(p, typeof r === 'string')) continue;
    const falta = Math.max(0, p.validaEm - agora());
    await alertar('proposto:' + p.tx, 'REGISTRO FALSO PROPOSTO: CANCELE',
      (r || `o registro ${p.epoca} (tx ${p.tx}) não apareceu nos arquivos do servidor em 10 min`) +
      `. Ele passa a valer em ${Math.floor(falta / 3600)} h ${Math.floor((falta % 3600) / 60)} min. O vigia NÃO conseguiu cancelar sozinho: cancele com a sua MetaMask (dono): ${LINK_CANCELAR} → Connect → cancelar → Write. Depois troque o publicador.`,
      'urgent', REPETIR_SUSPEITA_S);
  }
  // guarda só as propostas dos últimos 30 dias
  est.propostas = est.propostas.filter((p) => agora() - p.visto < 30 * 86400);
  const esperandoArquivo = est.propostas.some((p) => p.situacao === 'conferindo');

  // 4) raiz em vigor = registro em vigor do servidor (ultimo.json)
  const u = registro('ultimo');
  // (o servidor leva até 30 s para marcar um registro que acabou de valer: só avisa se continuar diferente)
  if (u && !esperandoArquivo && u.raiz.toLowerCase() !== raizRede.toLowerCase()) {
    est.raizDiferente = (est.raizDiferente || 0) + 1;
    if (est.raizDiferente >= 3) await alertar('raiz', 'raiz do contrato diferente da do servidor', `contrato: registro ${epocaEmVigor} raiz ${raizRede}; servidor: registro ${u.registro} raiz ${u.raiz}.`, 'urgent');
  } else { est.raizDiferente = 0; resolvido('raiz'); }

  // 5) gás do publicador
  const eth = Number(formatEther(await rede.getBalance({ address: PUBLICADOR })));
  if (eth < ETH_MINIMO) await alertar('eth', 'publicador com pouco ETH', `o publicador ${PUBLICADOR} tem ${eth.toFixed(6)} ETH na Base; cada registro gasta ~0,000008. Mande um pouco de ETH (Base) para ele.`, 'default');
  else resolvido('eth');
  let prontoParaCancelar = false;
  if (contaGuardiao) {
    const ethG = Number(formatEther(await rede.getBalance({ address: contaGuardiao.address })));
    if (ethG < ETH_MINIMO_GUARDIAO) await alertar('eth-guardiao', 'guardião com pouco ETH', `o guardião automático ${contaGuardiao.address} tem ${ethG.toFixed(6)} ETH na Base: sem ETH ele não consegue cancelar sozinho. Mande um pouco de ETH (Base) para ele.`, 'high');
    else resolvido('eth-guardiao');
    prontoParaCancelar = ethG >= ETH_MINIMO_GUARDIAO && getAddress(guardiao) === contaGuardiao.address;
  }

  // 6) o vigia de fora está vivo?
  if (FORA_URL && agora() - (est.foraVistoEm || 0) >= 600) {
    est.foraVistoEm = agora();
    let em = 0, porque = '';
    try { const r = await fetch(FORA_URL, { signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error('HTTP ' + r.status); em = Number((await r.json()).em) || 0; } catch (e) { porque = e.message; }
    if (em) est.foraEm = em;
    est.foraEm ??= agora(); // nunca leu: conta o tempo a partir de agora
    if (agora() - est.foraEm > FORA_PARADO_S) await alertar('fora', 'vigia de fora parado', `o vigia que roda no GitHub não dá sinal há ${((agora() - est.foraEm) / 3600).toFixed(1)} h${porque ? ` (${porque})` : ''}. Abra github.com/GraoCripto/vigia, aba Actions, e veja se está ligado.`, 'high', 24 * 3600);
    else resolvido('fora');
  }

  // sinal de vida: só depois de uma rodada inteira sem erro
  if (BATIDA) {
    fs.writeFileSync(BATIDA + '.tmp', JSON.stringify({ em: agora(), blocoDaRede: fim.toString(), registroEmVigor: Number(epocaEmVigor), cancelaSozinho: prontoParaCancelar }) + '\n');
    fs.renameSync(BATIDA + '.tmp', BATIDA);
  }
}

console.log(`vigia do Grão: contrato ${CONTRATO}, dono ${DONO}, publicador ${PUBLICADOR}, a cada ${INTERVALO_S}s; ${contaGuardiao ? 'cancela sozinho como guardião ' + contaGuardiao.address : 'SEM chave do guardião: só avisa'}`);
if (contaGuardiao && GUARDIAO && contaGuardiao.address !== GUARDIAO) console.error(`ATENÇÃO: a chave do vigia é de ${contaGuardiao.address}, mas o guardião esperado é ${GUARDIAO}: ele não vai conseguir cancelar`);
let falhasRede = 0;
for (;;) {
  try {
    await rodada();
    falhasRede = 0; resolvido('rede');
  } catch (e) {
    falhasRede++;
    console.error('rodada falhou:', e.shortMessage || e.message, e.details ? '| ' + String(e.details).slice(0, 300) : '', e.url ? '| ' + e.url : '');
    if (falhasRede >= 15) await alertar('rede', 'vigia sem acesso à rede', `${falhasRede} rodadas seguidas falharam: ${e.shortMessage || e.message}`, 'default');
  }
  try { salvar(); } catch (e) { console.error('não salvou o estado:', e.message); }
  if (env.UMA_VEZ) break;
  await new Promise((r) => setTimeout(r, INTERVALO_S * 1000));
}
