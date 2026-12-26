// Vigia de FORA do Grão: roda no GitHub (repositório separado), não na máquina do Grão. Não tem chave
// nenhuma e não mexe em nada: só confere o que é público e avisa pelo ntfy.
// Existe porque o outro vigia mora na mesma máquina que ele vigia: se ela cair, for invadida ou se ele
// parar, alguém de fora precisa perceber.
//
// A cada execução (uns 15 min):
//   1. quem manda no contrato (dono, publicador, guardião, cossignatário) é quem deveria ser;
//   2. cada registro na fila do contrato bate com a lista pública do servidor (a raiz é refeita aqui);
//   3. os registros continuam saindo e os blocos continuam fechando;
//   4. o vigia de dentro está vivo (site/vigia.json);
//   5. os arquivos do site não mudaram desde a última vez (se mudaram, diz quais).
// A cada 3 horas: a conferência COMPLETA (comum/conferir.js), que refaz tudo dos blocos até a raiz, sem
// confiar no servidor. Um registro só vale 8 h 20 min depois de proposto, então sempre dá tempo de agir.
//
// O estado fica em dados/estado.json (vai para o repositório). Se algum aviso urgente não for entregue, ou
// se houver problema grave, a execução termina com erro: aí o próprio GitHub manda um e-mail ao dono.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { createPublicClient, fallback, http, parseAbi } from 'viem';
import { conferir } from '../comum/conferir.js';
import { OFICIAL } from '../comum/oficial.js';

const env = process.env;
const SITE = env.SITE || 'https://graocripto.com.br';
const RPC = env.RPC || 'https://base-rpc.publicnode.com';
const RPC_RESERVA = env.RPC_RESERVA || (env.RPC ? null : 'https://mainnet.base.org');
const NTFY = env.NTFY_TOPICO ? (/^https?:/.test(env.NTFY_TOPICO) ? env.NTFY_TOPICO : 'https://ntfy.sh/' + env.NTFY_TOPICO) : '';
const PASTA = env.PASTA_DADOS || 'dados', ESTADO = path.join(PASTA, 'estado.json'), CACHE = env.PASTA_CACHE || 'cache';
const REFERENCIA = env.REFERENCIA ? JSON.parse(env.REFERENCIA) : OFICIAL; // outra só nos testes
const ESPERADOS = env.ESPERADOS ? JSON.parse(env.ESPERADOS) : {
  dono: '0x9593638Af316A341E781C288C1EDd9871d91c00A',
  publicador: '0x55d166cB7e13F74C8ae4bE9e356adFcc070C72DE',
  guardiao: '0x17cB4Bef9d7876A0764c6f278e0743b453834E77',
};
const COMPLETA_A_CADA_S = Number(env.COMPLETA_A_CADA_S || 3 * 3600 - 600);
const POR_MINUTO = Number(env.POR_MINUTO || 80); // pedidos ao servidor do Grão por minuto
const SEM_REGISTRO_S = 3 * 3600, SEM_BLOCO_S = 2 * 3600, VIGIA_PARADO_S = 20 * 60, SEM_ARQUIVO_S = 20 * 60;
const REPETIR = { urgent: 3600, high: 6 * 3600, default: 24 * 3600 };
const NAVEGADOR = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' };
const ZERO = '0x' + '0'.repeat(40);
const LINK = `https://basescan.org/address/${REFERENCIA.contrato}#writeContract`;
const agora = () => Math.floor(Date.now() / 1000), dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const buscarReal = globalThis.fetch;

fs.mkdirSync(PASTA, { recursive: true });
let est = { avisos: {}, site: null };
if (fs.existsSync(ESTADO)) est = { ...est, ...JSON.parse(fs.readFileSync(ESTADO, 'utf8')) };
let grave = false, naoEntregue = false;
const vivos = new Set();

/** Avisa no celular. Só conta como avisado se o ntfy aceitou; o mesmo aviso repete depois de um tempo. */
async function avisar(chave, titulo, texto, prioridade = 'high') {
  vivos.add(chave);
  if (prioridade === 'urgent') grave = true;
  console.log(`AVISO [${prioridade}] ${titulo}: ${texto}`);
  if (est.avisos[chave] && agora() - est.avisos[chave] < REPETIR[prioridade]) return;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await buscarReal(NTFY, { method: 'POST', body: texto.slice(0, 3500), headers: { Title: '=?UTF-8?B?' + Buffer.from(`Grão (vigia de fora): ${titulo}`).toString('base64') + '?=', Priority: prioridade, Tags: 'telescope' }, signal: AbortSignal.timeout(20_000) });
      if (r.ok) { est.avisos[chave] = agora(); return; }
      console.error('ntfy respondeu', r.status);
    } catch (e) { console.error('ntfy falhou:', e.message); }
    await dormir(Number(env.PAUSA_MS || 3000));
  }
  naoEntregue = true;
}
/** Avisos do grupo que não apareceram de novo: a situação acabou. */
const acabou = (grupo) => { for (const c of Object.keys(est.avisos)) if (c.startsWith(grupo + ':') && !vivos.has(c)) delete est.avisos[c]; };

let tentativas = 4; // depois que o servidor não respondeu a um pedido, os seguintes tentam uma vez só
const pedir = async (caminho, op = {}) => {
  for (let i = 1; ; i++) {
    try {
      const r = await buscarReal(SITE + caminho, { signal: AbortSignal.timeout(30_000), cache: 'no-store', ...op });
      if (r.status !== 429 && r.status < 500) return r;
      if (i >= tentativas) { tentativas = 1; throw new Error(`HTTP ${r.status}`); }
    } catch (e) { if (i >= tentativas) { tentativas = 1; throw e; } }
    await dormir(Number(env.PAUSA_MS || 5000) * i);
  }
};
const pedirJson = async (c) => { const r = await pedir(c); if (!r.ok) throw Object.assign(new Error(`${c}: HTTP ${r.status}`), { status: r.status }); return r.json(); };

const rede = createPublicClient({ transport: fallback([RPC, RPC_RESERVA].filter(Boolean).map((u) => http(u, { timeout: 20_000, retryCount: 2 }))) });
const abi = parseAbi(['function dono() view returns (address)', 'function donoPendente() view returns (address)', 'function publicador() view returns (address)',
  'function guardiao() view returns (address)', 'function cossignatario() view returns (address)', 'function fila() view returns (uint64, uint64)', 'function raiz() view returns (bytes32)',
  'function registroEmVigor() view returns (uint64, uint64, uint256, bytes32, bytes32)', 'function propostas(uint64) view returns (uint64 blocos, uint64 propostaEm, uint64 validaEm, uint256 distribuido, bytes32 raiz, bytes32 hashBloco)']);
const ler = (functionName, args = []) => rede.readContract({ address: REFERENCIA.contrato, abi, functionName, args });
const igual = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// ---- 1 e 2: contrato e fila
async function contrato() {
  const [dono, pendente, publicador, guardiao, cossig, vigor, fila] = await Promise.all(['dono', 'donoPendente', 'publicador', 'guardiao', 'cossignatario', 'registroEmVigor', 'fila'].map((f) => ler(f)));
  if (!igual(dono, ESPERADOS.dono)) await avisar('contrato:dono:' + dono, 'DONO DO CONTRATO MUDOU', `O dono agora é ${dono}. O certo é ${ESPERADOS.dono}.`, 'urgent');
  if (!igual(pendente, ZERO)) await avisar('contrato:pendente:' + pendente, 'TROCA DE DONO PROPOSTA', `Alguém propôs passar o contrato para ${pendente}. Se não foi você, a sua MetaMask pode estar em risco.`, 'urgent');
  if (igual(publicador, ZERO)) await avisar('contrato:suspenso', 'publicador suspenso', 'O contrato está sem publicador: nenhum registro novo sai até você pôr um pela MetaMask (trocarPublicador). O vigia de dentro faz isso quando pega um registro falso.', 'urgent');
  else if (!igual(publicador, ESPERADOS.publicador)) await avisar('contrato:publicador:' + publicador, 'PUBLICADOR MUDOU', `O publicador agora é ${publicador}. O certo é ${ESPERADOS.publicador}.`, 'urgent');
  if (!igual(guardiao, ESPERADOS.guardiao)) await avisar('contrato:guardiao:' + guardiao, 'GUARDIÃO MUDOU', `O guardião agora é ${guardiao}. O certo é ${ESPERADOS.guardiao}.`, 'urgent');
  if (!igual(cossig, ESPERADOS.cossignatario || ZERO)) await avisar('contrato:cossig:' + cossig, 'cossignatário ligado', `O cossignatário agora é ${cossig}. Se não foi você, algo está errado.`, 'urgent');
  acabou('contrato');

  const emVigor = Number(vigor[0]), ultima = Number(fila[1]);
  if (est.ultimaFila && ultima < est.ultimaFila) await avisar('cancelado:' + est.ultimaFila + ':' + ultima, 'registro cancelado', `A fila do contrato ia até o registro ${est.ultimaFila} e agora vai até o ${ultima}: alguém cancelou. Pode ter sido o vigia de dentro, ao pegar um registro falso. Veja se você recebeu o aviso dele.`, 'urgent');
  est.ultimaFila = ultima;
  const lista = [{ numero: emVigor, blocos: vigor[1], distribuido: vigor[2], raiz: vigor[3], hashBloco: vigor[4] }];
  for (let n = emVigor + 1; n <= ultima; n++) { const p = await ler('propostas', [BigInt(n)]); lista.push({ numero: n, blocos: p[0], propostaEm: Number(p[1]), validaEm: Number(p[2]), distribuido: p[3], raiz: p[4], hashBloco: p[5] }); }
  est.vistos ||= {};
  let semResposta = null; // servidor fora do ar não é registro sem lista (só o 404 é)
  for (const p of lista.filter((x) => x.numero > 0)) {
    const chave = `${p.numero}:${p.raiz}`; est.vistos[chave] ??= agora();
    let r = null, motivo = null;
    try { r = await pedirJson(`/api/registros/${p.numero}.json`); } catch (e) { motivo = e.message; if (e.status !== 404) { semResposta = e; vivos.add('registro:semlista:' + chave); vivos.add('registro:falso:' + chave); continue; } }
    if (!r) {
      if (agora() - est.vistos[chave] >= SEM_ARQUIVO_S) await avisar('registro:semlista:' + chave, `registro ${p.numero} sem lista pública`, `O contrato tem o registro ${p.numero}, mas o site não mostra a lista de saldos dele (${motivo}). ${quando(p)}`, 'urgent');
      continue;
    }
    const dif = [];
    let raiz = null; try { raiz = StandardMerkleTree.of(r.saldos, ['address', 'uint256']).root; } catch { /* lista vazia ou torta */ }
    if (raiz !== p.raiz.toLowerCase()) dif.push('os saldos da lista não formam a raiz do contrato');
    if (BigInt(r.blocos) !== p.blocos) dif.push('blocos');
    if (BigInt(r.distribuido) !== p.distribuido) dif.push('total');
    if (!igual(r.hashBloco, p.hashBloco)) dif.push('hash do bloco');
    if (dif.length) await avisar('registro:falso:' + chave, `REGISTRO ${p.numero} NÃO BATE`, `O registro ${p.numero} do contrato não é o que o site mostra: ${dif.join(', ')}. ${quando(p)}`, 'urgent');
  }
  for (const c of Object.keys(est.vistos)) if (!lista.some((p) => c === `${p.numero}:${p.raiz}`)) delete est.vistos[c];
  acabou('registro');
  if (semResposta) throw semResposta;
  return { emVigor, ultima, ultimaProposta: Math.max(0, ...lista.map((p) => p.propostaEm || 0)) };
}
const quando = (p) => (!p.validaEm ? 'Ele JÁ está valendo.' : `Ele passa a valer em ${Math.max(0, (p.validaEm - agora()) / 3600).toFixed(1)} h. Para cancelar com a sua MetaMask: ${LINK} (cancelarDesde, número ${p.numero}).`);

// ---- 3 e 4: servidor e vigia de dentro
async function movimento({ ultima, ultimaProposta }) {
  let e;
  try { e = await pedirJson('/api/estado'); } catch (x) { await avisar('servidor:fora', 'servidor sem responder', `Tentei 4 vezes: ${x.message}.`, 'high'); return; }
  if (est.blocos !== e.blocos) { est.blocos = e.blocos; est.blocosEm = agora(); }
  if (agora() - est.blocosEm > SEM_BLOCO_S) await avisar('servidor:blocos', 'nenhum bloco novo', `O último bloco é o ${e.blocos} há ${((agora() - est.blocosEm) / 3600).toFixed(1)} h. Ou ninguém está minerando, ou o servidor travou.`, 'high');
  // se há blocos ainda sem registro e nada foi proposto há horas, os registros pararam
  if (ultimaProposta) est.ultimaProposta = ultimaProposta;
  const parado = agora() - (est.ultimaProposta || agora());
  if (parado > SEM_REGISTRO_S && agora() - est.blocosEm < SEM_BLOCO_S) await avisar('servidor:registros', 'registros pararam', `O último registro (${ultima}) foi proposto há ${(parado / 3600).toFixed(1)} h, e deveria sair um por hora. Pode ser falta de ETH no publicador, a cópia de segurança falhando ou uma publicação suspensa.`, 'high');
  acabou('servidor');

  let v = null, porque = '';
  try { v = await pedirJson('/vigia.json'); } catch (x) { porque = x.message; }
  const idade = v ? agora() - Number(v.em) : null;
  if (!v || !(idade < VIGIA_PARADO_S)) await avisar('vigia:parado', 'o vigia de dentro parou', v ? `O último sinal dele foi há ${Math.round(idade / 60)} min. Sem ele, um registro falso não é cancelado sozinho.` : `Não achei o sinal dele (${porque}).`, 'urgent');
  else if (v.cancelaSozinho === false) await avisar('vigia:semchave', 'o vigia de dentro não consegue cancelar', 'Ele está rodando, mas sem a chave do guardião ou sem ETH para a taxa.', 'high');
  acabou('vigia');
}

// ---- 5: arquivos do site
const limpo = (t) => t.replace(/\?v=[a-z0-9]+/g, '?v=');
async function arquivosDoSite() {
  const fila = ['/', '/en/', '/saque-emergencia', '/selo.js', '/selo-quadro', '/download/grao-conferir.mjs', '/download/graominer.zip', '/download/grao-saque-emergencia.html'], vistos = new Map();
  const juntar = (texto, padrao) => { for (const m of texto.matchAll(padrao)) { const c = m[1].split(/[?#]/)[0]; if (!c.startsWith('/api/') && c !== '/vigia.json' && !c.startsWith('//') && !fila.includes(c)) fila.push(c); } };
  for (let i = 0; i < fila.length && i < 400; i += 6) await Promise.all(fila.slice(i, i + 6).map(async (c) => {
    const r = await pedir(c, { headers: NAVEGADOR, redirect: 'manual' });
    const corpo = Buffer.from(await r.arrayBuffer()), tipo = r.headers.get('content-type') || '';
    const texto = /text|javascript|json|svg/.test(tipo) || /\.(m?js|css|html)$/.test(c) ? corpo.toString('utf8') : null;
    if (r.status !== 200) { vistos.set(c, `HTTP ${r.status}`); return; }
    if (texto && /html/.test(tipo)) juntar(texto, /(?:href|src)="(\/[^"]*)"/g);
    if (texto && /\.js$/.test(c)) juntar(texto, /["'`](\/js\/[\w-]+\.js)/g);
    vistos.set(c, createHash('sha256').update(texto === null ? corpo : limpo(texto)).digest('hex'));
  }));
  return Object.fromEntries([...vistos].sort(([a], [b]) => (a < b ? -1 : 1)));
}
async function site() {
  let agoraTem = await arquivosDoSite();
  const diferenca = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((c) => a[c] !== b[c]).sort();
  if (!est.site) { est.site = agoraTem; console.log(`site: ${Object.keys(agoraTem).length} arquivos anotados pela primeira vez`); return; }
  let mudou = diferenca(est.site, agoraTem);
  if (!mudou.length) return;
  await dormir(Number(env.ESPERA_SITE_MS || 45_000)); // pode ser uma publicação no meio: olha de novo
  agoraTem = await arquivosDoSite(); mudou = diferenca(est.site, agoraTem);
  if (!mudou.length) return;
  const nomes = mudou.map((c) => c + (!(c in agoraTem) ? ' (sumiu)' : !(c in est.site) ? ' (novo)' : /^HTTP/.test(agoraTem[c]) ? ` (${agoraTem[c]})` : ''));
  const chave = 'site:' + createHash('sha256').update(JSON.stringify(agoraTem)).digest('hex').slice(0, 16);
  await avisar(chave, 'o site mudou', `${mudou.length} arquivo(s): ${nomes.slice(0, 12).join(', ')}${nomes.length > 12 ? '…' : ''}. Se foi você que publicou agora, está tudo certo. Se NÃO foi, alguém trocou o site: não use a carteira do site e tire do ar.`, 'high');
  if (est.avisos[chave]) { est.site = agoraTem; delete est.avisos[chave]; } // só esquece o antigo depois de o aviso chegar
}

// ---- conferência completa, guardando em cache o que já está fechado (não muda mais)
async function completa() {
  fs.mkdirSync(CACHE, { recursive: true });
  const arq = (c) => path.join(CACHE, createHash('sha256').update(REFERENCIA.contrato + '|' + c).digest('hex'));
  const guardado = (c) => { try { return fs.readFileSync(arq(c), 'utf8'); } catch { return null; } };
  const fim = Number(await rede.getBlockNumber()), ultimoBloco = Number((await pedirJson('/api/estado')).blocos), emVigor = Number((await ler('registroEmVigor'))[0]);
  let ultimoPedido = 0;
  // servidor: páginas cheias de blocos e listas de registros que já valem não mudam (a âncora delas está no contrato, e a
  // conferência refaz a corrente inteira: um arquivo velho errado apareceria como problema)
  const buscar = async (url) => {
    const c = String(url).slice(SITE.length), m = c.match(/^\/api\/conferir\/blocos\?de=(\d+)&ate=(\d+)$/);
    const n = Number(c.match(/^\/api\/registros\/(\d+)\.json$/)?.[1] || 0);
    const fixo = n ? n < emVigor - 5 : m && Number(m[2]) - Number(m[1]) === 999 && Number(m[2]) < ultimoBloco - 1000;
    const g = fixo && guardado(c);
    if (g) return new Response(g);
    const espera = ultimoPedido + 60_000 / POR_MINUTO - Date.now(); ultimoPedido = Math.max(Date.now(), ultimoPedido + 60_000 / POR_MINUTO);
    if (espera > 0) await dormir(espera);
    const r = await buscarReal(url, { signal: AbortSignal.timeout(60_000) });
    if (!fixo || !r.ok) return r;
    const t = await r.text(); fs.writeFileSync(arq(c), t); return new Response(t);
  };
  // rede: eventos de trechos antigos
  globalThis.fetch = async (u, o) => {
    let p = null; try { p = JSON.parse(o.body); } catch { /* não é da rede */ }
    if (p?.method !== 'eth_getLogs' || !(Number(p.params[0].toBlock) < fim - 20_000)) return buscarReal(u, o);
    const c = JSON.stringify(p.params), g = guardado(c);
    if (g) return Response.json({ jsonrpc: '2.0', id: p.id, result: JSON.parse(g) });
    const r = await buscarReal(u, o), t = await r.text();
    try { const j = JSON.parse(t); if (j.result) fs.writeFileSync(arq(c), JSON.stringify(j.result)); } catch { /* resposta torta: não guarda */ }
    return new Response(t, { status: r.status, headers: { 'content-type': 'application/json' } });
  };
  const t0 = Date.now();
  try {
    const r = await conferir({ api: SITE, rpc: RPC, referencia: REFERENCIA, porMinuto: 1e6, buscar });
    console.log(`conferência completa em ${Math.round((Date.now() - t0) / 1000)} s: ${r.ok ? 'tudo certo' : r.problemas.length + ' problema(s)'}; ${JSON.stringify({ ...r.resumo, fila: undefined })}`);
    for (const p of r.problemas) console.log(' - ' + p);
    est.completa = { em: agora(), ok: r.ok, registros: r.resumo.registros, blocos: r.resumo.blocos };
    est.completaFalhas = 0;
    if (r.ok && env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, 'completa=sim\n'); // só então vale guardar o cache
    if (!r.ok) {
      fs.rmSync(CACHE, { recursive: true, force: true }); // na próxima, tudo de novo da fonte
      est.completa.em = 0; // e a próxima é já na execução seguinte
      const maisNovo = Math.max(0, ...r.problemas.map((p) => Number(p.match(/registro (\d+)/)?.[1] || 0)));
      await avisar('completa:problema', 'A CONFERÊNCIA ACHOU PROBLEMA', `${r.problemas.length} problema(s). O primeiro: ${r.problemas[0].slice(0, 400)}. ${maisNovo ? `Se o registro ${maisNovo} for falso, ele pode ser cancelado enquanto espera na fila: ${LINK}` : ''}`, 'urgent');
    }
  } catch (e) {
    est.completaFalhas = (est.completaFalhas || 0) + 1;
    console.error('a conferência completa não terminou:', e.shortMessage || e.message);
    if (est.completaFalhas >= 4) await avisar('completa:naoterminou', 'conferência completa sem terminar', `Falhou ${est.completaFalhas} vezes seguidas: ${e.shortMessage || e.message}`, 'high');
  } finally { globalThis.fetch = buscarReal; }
  acabou('completa');
}

async function passo(nome, f) {
  try { const r = await f(); est.falhas = { ...est.falhas, [nome]: 0 }; return r; } catch (e) {
    const n = ((est.falhas || {})[nome] || 0) + 1; est.falhas = { ...est.falhas, [nome]: n };
    console.error(`${nome}: não deu para conferir (${n}ª vez seguida): ${e.shortMessage || e.message}`);
    if (n >= 3) await avisar('passo:' + nome, `não consigo conferir: ${nome}`, `${n} vezes seguidas: ${e.shortMessage || e.message}`, 'high');
    return null;
  }
}
if (!NTFY) { console.error('falta o segredo NTFY_TOPICO'); process.exit(1); }
const primeira = !est.em;
const rFila = await passo('contrato', contrato);
await passo('servidor', () => movimento(rFila || { ultima: est.ultimaFila, ultimaProposta: 0 }));
await passo('site', site);
if (agora() - (est.completa?.em || 0) >= COMPLETA_A_CADA_S) await completa();
acabou('passo');
// sinal de vida para você: na primeira vez e uma vez por semana
if (!grave && !naoEntregue && agora() - (est.sinalEm || 0) > 7 * 86400) {
  await avisar('sinal', primeira ? 'ligado' : 'tudo certo na semana', `${primeira ? 'O vigia de fora está funcionando.' : 'O vigia de fora continua funcionando.'} Última conferência completa: ${est.completa?.ok ? `${est.completa.registros} registros e ${est.completa.blocos} blocos, tudo certo` : 'ainda não terminou'}.`, 'default');
  if (est.avisos.sinal) { est.sinalEm = agora(); delete est.avisos.sinal; }
}
est.em = agora();
fs.writeFileSync(ESTADO + '.tmp', JSON.stringify(est, null, 1) + '\n'); fs.renameSync(ESTADO + '.tmp', ESTADO);
console.log(grave ? 'TERMINOU COM PROBLEMA GRAVE' : 'terminou: ' + (Object.keys(est.avisos).length ? 'com avisos abertos' : 'tudo certo'));
process.exit(grave || naoEntregue ? 1 : 0);
