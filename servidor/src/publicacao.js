// Publica no contrato, uma vez por período, o total acumulado de cada endereço (raiz de Merkle).
import { createPublicClient, createWalletClient, http, parseAbi, parseAbiItem, defineChain, toEventSelector, decodeEventLog } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { config } from './config.js';
import { db, lerEstado, gravarEstado, gravarFirme } from './db.js';
import { exportarRegistro, exportarUltimo, apagarRegistro } from './registros.js';
import { pesado } from './pesado.js';
import { copiarAntesDeEnviar, limparPropostas } from './propostas.js';
import { anotar, fecharDiario } from './diario.js';

export const abi = parseAbi([
  // versão 4 do contrato: o registro é PROPOSTO, entra numa fila e só vale `espera` depois (o guardião pode cancelar)
  'function publicar(uint64 blocos_, uint256 distribuido_, bytes32 raiz_, bytes32 hashBloco_, bytes assinatura)',
  'function registroEmVigor() view returns (uint64 epoca_, uint64 blocos_, uint256 distribuido_, bytes32 raiz_, bytes32 hashBloco_)',
  'function propostas(uint64) view returns (uint64 blocos, uint64 propostaEm, uint64 validaEm, uint256 distribuido, bytes32 raiz, bytes32 hashBloco)',
  'function fila() view returns (uint64 emVigor, uint64 ultima)',
  'function MAX_FILA() view returns (uint64)',
  'function blocosPermitidos() view returns (uint256)',
  'function espera() view returns (uint256)',
  'function cossignatario() view returns (address)',
  'function efetivar() returns (bool)',
  'function hashBloco() view returns (bytes32)',
  'function raiz() view returns (bytes32)',
  'function blocosPossiveis() view returns (uint256)',
  'function emissaoAte(uint256 n) view returns (uint256)',
  'function reciclado() view returns (uint256)',
  'function epoca() view returns (uint64)',
  'function blocos() view returns (uint64)',
  'function distribuido() view returns (uint256)',
  'function sacado(address) view returns (uint256)',
  'function inicio() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
  'function pago() view returns (uint256)',
  'function emitido() view returns (uint256)',
  'function sacar(address conta, uint256 total, bytes32[] prova)',
  'function pagar(address recebedor, uint256 valor, uint16 queimaBps, uint16 mineradoresBps, bytes32 ref)',
  'error NaoAutorizado()',
  'error BlocosDemais()',
  'error AcimaDaCurva()',
  'error Retrocesso()',
  'error FilaCheia()',
  'error AssinaturaInvalida()',
  'event Pago(address indexed pagador, address indexed recebedor, bytes32 indexed ref, uint256 valor, uint256 paraRecebedor, uint256 queimado, uint256 paraMineradores)',
]);

export const ativo = Boolean(config.rpc && config.contrato && config.chavePublicador);

const rede = defineChain({
  id: config.chainId,
  name: 'rede',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [config.rpc || 'http://127.0.0.1:8545'] } },
});
export const leitor = createPublicClient({ chain: rede, transport: http(config.rpc || undefined) });
const escritor = ativo
  ? createWalletClient({ chain: rede, transport: http(config.rpc), account: privateKeyToAccount(config.chavePublicador) })
  : null;

const c = { address: config.contrato, abi };

const contasAtribuir = db.prepare("SELECT conta, total, reciclado, atribuido, destino FROM contas");
const lerDestino = db.prepare('SELECT total FROM destinos WHERE destino = ?');
const gravarDestino = db.prepare('INSERT INTO destinos (destino, total) VALUES (?, ?) ON CONFLICT(destino) DO UPDATE SET total = excluded.total');
const marcarAtribuido = db.prepare('UPDATE contas SET atribuido = ? WHERE conta = ?');
const pesoDesde = db.prepare('SELECT conta, SUM(peso) AS peso FROM trabalho WHERE bloco > ? GROUP BY conta');
const somarReciclado = db.prepare('UPDATE contas SET reciclado = ? WHERE conta = ?');
const lerReciclado = db.prepare('SELECT reciclado FROM contas WHERE conta = ?');
// versão 3: cada linha de `epocas` é um registro PROPOSTO e confirmado na rede; `valida_em` é quando ele
// passa a valer e `valeu` vira 1 quando a rede confirma que ele está em vigor (as provas de saque saem só
// dos que valeram). Um registro cancelado pelo guardião é desfeito no banco (desfazerCancelado).
if (!db.prepare("SELECT 1 FROM pragma_table_info('epocas') WHERE name = 'valida_em'").get()) {
  db.exec('ALTER TABLE epocas ADD COLUMN valida_em INTEGER');
  db.exec('ALTER TABLE epocas ADD COLUMN valeu INTEGER NOT NULL DEFAULT 1'); // registros de antes valiam na hora
}
db.exec(`CREATE TABLE IF NOT EXISTS publicacao_pendente (
  id INTEGER PRIMARY KEY CHECK (id = 1),  -- no máximo uma de cada vez
  blocos INTEGER NOT NULL,
  distribuido TEXT NOT NULL,
  raiz TEXT NOT NULL,
  hash_bloco TEXT NOT NULL,
  arvore TEXT NOT NULL,                   -- a árvore exata que foi enviada
  tx TEXT,                                -- NULL se caiu antes de a rede devolver o hash
  desde_bloco TEXT NOT NULL,              -- bloco da rede antes do envio (para procurar o evento)
  criada_em INTEGER NOT NULL
)`);
// a árvore de um registro com muitas contas tem vários MB: nenhuma consulta deste fio lê a coluna
// `arvore` (quem lê é o fio separado, fio.js), e a cópia da pendente é feita dentro do banco
const EPOCA = 'numero, blocos, distribuido, raiz, tx, criada_em, hash_bloco, valida_em, valeu';
const inserirEpoca = db.prepare(`INSERT INTO epocas (numero, blocos, distribuido, raiz, arvore, tx, criada_em, hash_bloco, valida_em, valeu)
  SELECT @numero, blocos, distribuido, raiz, arvore, @tx, @criada_em, hash_bloco, @valida_em, 0 FROM publicacao_pendente WHERE id = 1`);
const hashDoBlocoN = db.prepare('SELECT hash FROM blocos WHERE numero = ?');
const ultimaEpocaStmt = db.prepare(`SELECT ${EPOCA} FROM epocas ORDER BY numero DESC LIMIT 1`);
const emVigorStmt = db.prepare(`SELECT ${EPOCA} FROM epocas WHERE valeu = 1 ORDER BY numero DESC LIMIT 1`);
const marcarValeu = db.prepare('UPDATE epocas SET valeu = 1 WHERE numero <= ? AND valeu = 0');
// só registros que já valeram perdem a árvore (os que esperam precisam dela para mostrar o "pendente")
const limparArvores = db.prepare("UPDATE epocas SET arvore = '' WHERE numero < ? AND valeu = 1 AND arvore != ''");
const pendentesStmt = db.prepare(`SELECT ${EPOCA} FROM epocas WHERE valeu = 0 ORDER BY numero`);

/** O GRAO que entrou no caixa dos mineradores (pelos pagamentos) é dividido entre quem minerou desde a última publicação. */
const distribuirReciclado = db.transaction((recicladoNaRede) => {
  const jaDistribuido = BigInt(lerEstado('reciclado_distribuido', '0'));
  const novo = recicladoNaRede - jaDistribuido;
  if (novo <= 0n) return 0n;
  const desde = Number(lerEstado('blocos_publicados', '0'));
  const linhas = pesoDesde.all(desde);
  const pesoTotal = linhas.reduce((s, l) => s + BigInt(l.peso), 0n);
  if (pesoTotal === 0n) return 0n; // ninguém minerou: fica para a próxima
  let dado = 0n;
  const partes = [];
  for (const l of linhas) {
    const parte = (novo * BigInt(l.peso)) / pesoTotal;
    if (parte === 0n) continue;
    const r = BigInt(lerReciclado.get(l.conta).reciclado);
    somarReciclado.run((r + parte).toString(), l.conta);
    partes.push([l.conta, parte.toString()]);
    dado += parte;
  }
  gravarEstado('reciclado_distribuido', (jaDistribuido + dado).toString());
  anotar('reciclado', { naRede: recicladoNaRede.toString(), antes: jaDistribuido.toString(), desde, ate: Number(lerEstado('ultimo_bloco', '0')), pesoTotal: pesoTotal.toString(), partes });
  return dado;
});

/** Passa o que cada conta ganhou para o endereço de destino dela (valores só crescem). */
const atribuir = db.transaction(() => {
  const linhas = [];
  for (const r of contasAtribuir.all()) {
    const ganho = BigInt(r.total) + BigInt(r.reciclado);
    const delta = ganho - BigInt(r.atribuido);
    if (delta <= 0n) continue;
    const destino = r.destino || r.conta;
    const d = lerDestino.get(destino);
    gravarDestino.run(destino, ((d ? BigInt(d.total) : 0n) + delta).toString());
    marcarAtribuido.run(ganho.toString(), r.conta);
    linhas.push([r.conta, destino, delta.toString()]);
  }
  if (linhas.length) anotar('atribuicao', { ate: Number(lerEstado('ultimo_bloco', '0')), linhas });
  // foto: o número do último bloco é lido na mesma transação da atribuição. Depois disso a publicação
  // espera a rede (moverSaldosDeLigadas), e nesse meio um bloco novo pode fechar; ele fica para o
  // próximo registro, em vez de entrar no `blocos` sem estar nas folhas (auditoria M1)
  return Number(lerEstado('ultimo_bloco', '0'));
});

// Identidade ligada a uma carteira DEPOIS de já ter saldo registrado no próprio endereço.
// O que ela não sacou passa para a carteira ligada em duas etapas, sem chance de pagar duas vezes:
//  1) num registro, a folha da identidade cai para o que ela já sacou (daí em diante, nada mais
//     sai por ela: a raiz nova não tem saldo para ela);
//  2) no registro seguinte, lê no contrato quanto ela chegou a sacar (agora é final) e soma o
//     resto na carteira ligada.
db.exec(`CREATE TABLE IF NOT EXISTS mudancas (
  conta TEXT PRIMARY KEY,   -- a identidade que foi ligada
  valor TEXT NOT NULL,      -- saldo registrado dela no momento da etapa 1
  lido TEXT NOT NULL,       -- quanto ela tinha sacado quando a etapa 1 foi feita (a folha dela ficou nisso)
  epoca INTEGER             -- registro que publicou a etapa 1 (NULL até publicar)
)`);
const ligadasComSaldo = db.prepare(`SELECT c.conta, d.total FROM contas c JOIN destinos d ON d.destino = c.conta
  WHERE c.destino IS NOT NULL AND c.destino != c.conta AND d.total != '0'
  AND c.conta NOT IN (SELECT conta FROM mudancas)`);
// etapa 2 só quando o registro da etapa 1 já VALE: com a fila, enquanto ele espera, a identidade ainda
// pode sacar pelo registro anterior (com a folha cheia), e o "sacado" lido ainda não é final
const mudancasProntas = db.prepare(`SELECT m.conta, m.valor, m.lido, c.destino FROM mudancas m JOIN contas c ON c.conta = m.conta
  JOIN epocas e ON e.numero = m.epoca WHERE m.epoca IS NOT NULL AND e.valeu = 1`);
const novaMudanca = db.prepare('INSERT INTO mudancas (conta, valor, lido, epoca) VALUES (?, ?, ?, NULL)');
const apagarMudanca = db.prepare('DELETE FROM mudancas WHERE conta = ?');
const marcarMudancas = db.prepare('UPDATE mudancas SET epoca = ? WHERE epoca IS NULL');
const sacadoNaRede = (conta) => leitor.readContract({ ...c, functionName: 'sacado', args: [conta] });

/** Lê o "sacado" de várias contas, 50 de cada vez (muitas identidades ligadas não podem estourar a RPC). */
async function lerSacados(contas) {
  const r = [];
  for (let i = 0; i < contas.length; i += 50) r.push(...await Promise.all(contas.slice(i, i + 50).map(sacadoNaRede)));
  return r;
}

/** Etapa 2 das mudanças já publicadas e etapa 1 das novas. Lê o contrato antes de mexer no banco. */
async function moverSaldosDeLigadas() {
  const prontas = mudancasProntas.all();
  const novas = ligadasComSaldo.all();
  if (!prontas.length && !novas.length) return;
  const sacProntas = await lerSacados(prontas.map((m) => m.conta));
  const sacNovas = await lerSacados(novas.map((l) => l.conta));
  db.transaction(() => {
    prontas.forEach((m, i) => {
      // se ela sacou entre a leitura e a publicação da etapa 1, esse saque volta a contar na folha
      // dela (sem dar direito a mais nada: folha = sacado), para a soma continuar fechando
      const sacou = sacProntas[i] - BigInt(m.lido);
      if (sacou > 0n) {
        const f = lerDestino.get(m.conta);
        gravarDestino.run(m.conta, ((f ? BigInt(f.total) : 0n) + sacou).toString());
      }
      const resto = BigInt(m.valor) - sacProntas[i];
      if (resto > 0n && m.destino && m.destino !== m.conta) {
        const d = lerDestino.get(m.destino);
        gravarDestino.run(m.destino, ((d ? BigInt(d.total) : 0n) + resto).toString());
        console.log(`saldo da identidade ${m.conta} passado para a carteira ligada ${m.destino}: ${resto}`);
      }
      anotar('etapa2', { conta: m.conta, valor: m.valor, lido: m.lido, sacado: sacProntas[i].toString(), destino: m.destino, resto: (resto > 0n && m.destino && m.destino !== m.conta ? resto : 0n).toString() });
      apagarMudanca.run(m.conta);
    });
    novas.forEach((l, i) => {
      if (BigInt(l.total) <= sacNovas[i]) return; // já sacou tudo
      gravarDestino.run(l.conta, sacNovas[i].toString());
      novaMudanca.run(l.conta, l.total, sacNovas[i].toString());
      anotar('etapa1', { conta: l.conta, folha: l.total, sacado: sacNovas[i].toString() });
      console.log(`identidade ${l.conta} ligada com saldo registrado: ${l.total} sai dela neste registro e vai para a carteira no próximo`);
    });
  })();
}

// ------------------------------------------------------------ publicação segura (auditoria M2, fase 2)
// Cada registro passa por: reconciliação com a rede → montagem → pré-checagens (blocos, curva, folha
// nunca diminui, todas as provas) → simulação → gravação da "publicação pendente" no banco → envio →
// espera de CONFIRMACOES blocos → registro gravado. Se o servidor cair, a RPC falhar ou o recibo não
// vier, a pendente fica no banco e é resolvida antes de qualquer envio novo: procura o recibo e o
// evento Publicado com aquela raiz. Assim nunca sai uma segunda transação para o mesmo registro.

const eventoProposto = parseAbiItem('event Proposto(uint64 indexed epoca, uint64 blocos, uint256 distribuido, bytes32 raiz, bytes32 hashBloco, uint64 validaEm)');
const eventoCancelado = parseAbiItem('event Cancelado(uint64 indexed epoca, bytes32 raiz, address por)');
const TOPICO_PROPOSTO = toEventSelector(eventoProposto);
const leitorEventos = config.rpcEventos && config.rpcEventos !== config.rpc
  ? createPublicClient({ chain: rede, transport: http(config.rpcEventos) })
  : leitor;
const LOTE_LOGS = 2000n;


const lerPendente = db.prepare('SELECT blocos, distribuido, raiz, hash_bloco, tx, desde_bloco, criada_em FROM publicacao_pendente WHERE id = 1');
const gravarPendente = db.prepare(`INSERT INTO publicacao_pendente (id, blocos, distribuido, raiz, hash_bloco, arvore, tx, desde_bloco, criada_em)
  VALUES (1, @blocos, @distribuido, @raiz, @hash_bloco, @arvore, NULL, @desde_bloco, @criada_em)`);
const gravarTxPendente = db.prepare('UPDATE publicacao_pendente SET tx = ? WHERE id = 1');
const apagarPendente = db.prepare('DELETE FROM publicacao_pendente WHERE id = 1');

let publicando = false;
const MAX_FILA = 64; // igual ao do contrato (conferido na partida)
const agoraUnix = () => Math.floor(Date.now() / 1000);

/** Grava no banco o registro que a rede confirmou (a partir da pendente) e apaga a pendente. */
async function finalizar(p, tx, epoca, validaEm) {
  gravarFirme(db.transaction(() => {
    inserirEpoca.run({ numero: epoca, tx, criada_em: agoraUnix(), valida_em: validaEm });
    marcarMudancas.run(epoca);
    fecharDiario(epoca);
    gravarEstado('blocos_publicados', p.blocos);
    gravarEstado('ultima_publicacao', agoraUnix());
    apagarPendente.run();
  }));
  try {
    await exportarRegistro(epoca);
    limparPropostas();
    // a árvore completa só é necessária para as provas do registro em vigor; as antigas já estão
    // nos arquivos públicos (registros/<n>.json, também no B2). Guarda só as 3 últimas no banco.
    const ev = emVigorStmt.get();
    if (ev) limparArvores.run(ev.numero - 2);
  } catch (e) { console.error('erro ao exportar o registro (a publicação valeu):', e.message); }
  console.log(`registro ${epoca} proposto: ${p.blocos} blocos, raiz ${p.raiz}, tx ${tx}; vale a partir de ${new Date(validaEm * 1000).toISOString()}`);
  return epoca;
}

const confirmado = async (blocoDaTx) => (await leitor.getBlockNumber({ cacheTime: 0 })) - blocoDaTx + 1n >= BigInt(config.confirmacoes);

/** Procura na rede o evento Publicado com a raiz dada, a partir de um bloco. */
async function procurarEvento(evento, raiz, desde) {
  const fim = await leitorEventos.getBlockNumber({ cacheTime: 0 });
  let lote = LOTE_LOGS;
  for (let de = desde; de <= fim;) {
    const ate = de + lote - 1n < fim ? de + lote - 1n : fim;
    let logs;
    try {
      logs = await leitorEventos.getLogs({ address: config.contrato, event: evento, fromBlock: de, toBlock: ate });
    } catch (e) {
      if (lote <= 50n) throw e;
      lote /= 4n; // a RPC recusou o intervalo (algumas só aceitam 200 blocos): pede pedaços menores
      continue;
    }
    const l = logs.find((x) => x.args.raiz.toLowerCase() === raiz.toLowerCase());
    if (l) return l;
    de = ate + 1n;
  }
  return null;
}

/**
 * Resolve a publicação pendente, se houver. Devolve:
 *  'livre'      nenhuma pendente (pode montar um registro novo);
 *  'esperando'  ainda não dá para saber se ela entrou (não enviar nada);
 *  número       a época que a pendente virou (já gravada no banco).
 */
async function resolverPendente() {
  const p = lerPendente.get();
  if (!p) return 'livre';
  if (p.tx) {
    const recibo = await leitor.getTransactionReceipt({ hash: p.tx }).catch(() => null);
    if (recibo) {
      if (recibo.status !== 'success') {
        apagarPendente.run();
        console.error(`a publicação ${p.tx} reverteu na rede: o registro será montado de novo`);
        return 'livre';
      }
      if (!(await confirmado(recibo.blockNumber))) return 'esperando';
      const ev = recibo.logs.find((l) => l.address.toLowerCase() === config.contrato && l.topics[0] === TOPICO_PROPOSTO);
      const { args } = decodeEventLog({ abi: [eventoProposto], data: ev.data, topics: ev.topics });
      return finalizar(p, p.tx, Number(args.epoca), Number(args.validaEm));
    }
  }
  // sem recibo (o servidor caiu antes de receber o hash, ou a RPC perdeu a transação): o evento decide
  const l = await procurarEvento(eventoProposto, p.raiz, BigInt(p.desde_bloco));
  if (l) {
    if (!(await confirmado(l.blockNumber))) return 'esperando';
    if (p.tx && p.tx !== l.transactionHash) console.log(`a pendente entrou por outra transação: ${l.transactionHash}`);
    return finalizar(p, l.transactionHash, Number(l.args.epoca), Number(l.args.validaEm));
  }
  if (agoraUnix() - p.criada_em < config.esperaPendenteS) return 'esperando';
  apagarPendente.run();
  console.error(`a publicação pendente (raiz ${p.raiz}, tx ${p.tx || 'sem hash'}) não apareceu na rede em ${config.esperaPendenteS} s: descartada, o registro será montado de novo`);
  return 'livre';
}

/** Só resolve a pendente (chamado a cada 30 s, mesmo fora da hora de publicar). */
export async function cuidarDaPendente() {
  if (!ativo || publicando) return null;
  const temPendente = Boolean(lerPendente.get());
  if (!temPendente && ultimaEpocaStmt.get()?.valeu !== 0) return null;
  publicando = true;
  try {
    let r = null;
    if (temPendente) { const x = await resolverPendente(); r = typeof x === 'number' ? x : null; }
    // registro proposto esperando valer: marca quando valer, desfaz se for cancelado
    if (ultimaEpocaStmt.get()?.valeu === 0) await acompanharRegistros();
    return r;
  } finally { publicando = false; }
}

// ------------------------------------------------------------ registro em vigor × proposta (versão 3)

/** O que a rede diz agora: o registro em vigor (contando as propostas cuja espera acabou) e a fila. */
async function lerRegistrosNaRede() {
  const [vig, fila, recicladoNaRede] = await Promise.all([
    leitor.readContract({ ...c, functionName: 'registroEmVigor' }),
    leitor.readContract({ ...c, functionName: 'fila' }),
    leitor.readContract({ ...c, functionName: 'reciclado' }),
  ]);
  const emVigor = { epoca: Number(vig[0]), blocos: vig[1], distribuido: vig[2], raiz: vig[3].toLowerCase() };
  const ultimaNaRede = Number(fila[1]);
  // as propostas que ainda esperam, em ordem (emVigor+1 .. ultima)
  const nums = [];
  for (let n = emVigor.epoca + 1; n <= ultimaNaRede; n++) nums.push(n);
  const lidas = await Promise.all(nums.map((n) => leitor.readContract({ ...c, functionName: 'propostas', args: [BigInt(n)] })));
  const esperando = lidas.map((p, i) => ({ epoca: nums[i], blocos: p[0], distribuido: p[3], raiz: p[4].toLowerCase(), validaEm: Number(p[2]) }));
  // o fim da fila: a última proposta, ou o registro em vigor se a fila está vazia
  const fim = esperando.length ? esperando[esperando.length - 1] : emVigor;
  return { emVigor, esperando, fim, ultimaNaRede, recicladoNaRede };
}

const linhaDaEpoca = db.prepare(`SELECT ${EPOCA} FROM epocas WHERE numero = ?`);
const reabrirDiario = db.prepare('UPDATE diario SET epoca = NULL WHERE epoca = ?');
const reabrirMudancas = db.prepare('UPDATE mudancas SET epoca = NULL WHERE epoca = ?');
const apagarEpoca = db.prepare('DELETE FROM epocas WHERE numero = ?');

/**
 * Um registro proposto por este servidor foi cancelado na rede (pelo guardião ou pelo dono). Na fila,
 * cancelar o registro n cancela também os seguintes: desfaz no banco do n até o último, para o próximo
 * ciclo propor de novo. Os saldos acumulados não mudam (são somas que só crescem); as linhas do diário
 * e as mudanças em duas etapas desses registros voltam a ficar abertas e entram no próximo registro.
 */
async function desfazerCancelado(n) {
  const e = linhaDaEpoca.get(n);
  // procura o cancelamento a partir do bloco da proposta (não desde o lançamento)
  const desde = await leitor.getTransactionReceipt({ hash: e.tx }).then((r) => r.blockNumber).catch(() => config.desdeBloco);
  const cancel = await procurarEvento(eventoCancelado, e.raiz, desde);
  if (!cancel || Number(cancel.args.epoca) !== n) {
    throw new Error(`o registro ${n} (raiz ${e.raiz}) não está em vigor nem esperando na rede, e não achei o cancelamento: publicação suspensa`);
  }
  const ultimo = ultimaEpocaStmt.get().numero;
  const anterior = linhaDaEpoca.get(n - 1);
  db.transaction(() => {
    for (let i = ultimo; i >= n; i--) {
      apagarEpoca.run(i);
      reabrirDiario.run(i);
      reabrirMudancas.run(i);
    }
    gravarEstado('blocos_publicados', anterior ? anterior.blocos : 0);
    gravarEstado('ultima_publicacao', 0); // propõe de novo no próximo ciclo
  })();
  for (let i = ultimo; i >= n; i--) {
    try { apagarRegistro(i); } catch (err) { console.error(`não apagou o arquivo do registro cancelado ${i}:`, err.message); }
  }
  const quais = ultimo > n ? `os registros ${n} a ${ultimo} foram CANCELADOS` : `o registro ${n} foi CANCELADO`;
  console.error(`ATENÇÃO: ${quais} na rede por ${cancel.args.por} (tx ${cancel.transactionHash}). Desfeito no banco; o próximo ciclo propõe de novo.`);
}

/**
 * Acompanha os registros propostos por este servidor: marca como em vigor os que a espera já fez valer
 * e desfaz os que foram cancelados. Chamado a cada 30 s e antes de cada publicação. Devolve a rede.
 */
export async function acompanharRegistros() {
  const rede = await lerRegistrosNaRede();
  if (!ultimaEpocaStmt.get()) return rede;
  // 1) os que valeram
  if (rede.emVigor.epoca > 0) {
    const r = linhaDaEpoca.get(rede.emVigor.epoca);
    if (r && r.raiz.toLowerCase() === rede.emVigor.raiz && r.valeu === 0) {
      marcarValeu.run(rede.emVigor.epoca);
      try { await exportarUltimo(); } catch (err) { console.error('erro ao exportar o registro em vigor:', err.message); }
      console.log(`registro ${rede.emVigor.epoca} passou a valer`);
    }
  }
  // 2) os nossos que ainda deviam estar esperando: o primeiro que sumiu da fila foi cancelado (e os
  //    seguintes junto). Se no lugar dele valeu outro, a publicação fica suspensa (ver publicarEpoca).
  for (const r of pendentesStmt.all()) {
    if (r.numero <= rede.emVigor.epoca) continue;
    const naRede = rede.esperando.find((x) => x.epoca === r.numero);
    if (!naRede || naRede.raiz !== r.raiz.toLowerCase()) {
      if (naRede) break; // no lugar do nosso há outra proposta: é de fora, quem trata é publicarEpoca
      await desfazerCancelado(r.numero);
      break;
    }
  }
  return rede;
}

/** Monta o registro, confere tudo, simula e propõe. Devolve o número do registro proposto ou null. */
export async function publicarEpoca() {
  if (!ativo || publicando) return null;
  publicando = true;
  try {
    const sit = await resolverPendente();
    if (sit === 'esperando') return null;
    if (typeof sit === 'number') return sit;

    // reconciliação: cada proposta esperando na rede tem que ser nossa, e o banco tem que terminar
    // exatamente onde a fila da rede termina
    const { emVigor, esperando, fim, ultimaNaRede, recicladoNaRede } = await acompanharRegistros();
    const ultima = ultimaEpocaStmt.get();
    const epocaBanco = ultima ? ultima.numero : 0;
    const estranha = esperando.find((x) => linhaDaEpoca.get(x.epoca)?.raiz.toLowerCase() !== x.raiz);
    if (estranha) {
      throw new Error(`há na rede uma proposta (registro ${estranha.epoca}, raiz ${estranha.raiz}) que NÃO saiu deste servidor: publicação suspensa. Se não foi você, o guardião precisa cancelar até ${new Date(estranha.validaEm * 1000).toISOString()} e o publicador precisa ser trocado.`);
    }
    if (epocaBanco !== ultimaNaRede || (ultima && ultima.raiz.toLowerCase() !== fim.raiz)) {
      throw new Error(`banco (registro ${epocaBanco}) diferente da rede (fila até o registro ${ultimaNaRede}, raiz ${fim.raiz}): publicação suspensa. Banco restaurado de um backup antigo, ou registro publicado por fora do servidor?`);
    }
    if (esperando.length >= MAX_FILA) {
      console.log(`a fila do contrato está cheia (${esperando.length} propostas esperando): espera a próxima valer`);
      return null;
    }
    // a proposta nova entra no fim da fila e não pode ser menor que ela
    const blocosNaRede = fim.blocos, distribuidoNaRede = fim.distribuido;

    distribuirReciclado(recicladoNaRede);
    const blocos = atribuir();
    await moverSaldosDeLigadas();

    // montagem e conferência das folhas e das provas no fio separado: a mineração não espera
    const m = await pesado('registro', 'montar');
    if (!m.folhas) return null;
    // o contrato não deixa o distribuído diminuir; entre as duas etapas de uma mudança a soma das
    // folhas pode ficar um pouco abaixo do último publicado (o saldo em trânsito continua contado)
    const soma = BigInt(m.soma);
    const distribuido = soma > distribuidoNaRede ? soma : distribuidoNaRede;
    if (ultima && ultima.blocos === blocos && ultima.distribuido === distribuido.toString() && ultima.raiz === m.raiz) return null;

    // pré-checagens: tudo o que o contrato recusaria, e o que ele não confere (as folhas)
    if (BigInt(blocos) < blocosNaRede) throw new Error(`o banco tem ${blocos} blocos e a rede já ${blocosNaRede}: publicação cancelada`);
    const possiveis = await leitor.readContract({ ...c, functionName: 'blocosPermitidos' });
    if (BigInt(blocos) > possiveis) throw new Error(`${blocos} blocos é mais do que o contrato permite agora (${possiveis}): publicação cancelada`);
    const limite = (await leitor.readContract({ ...c, functionName: 'emissaoAte', args: [BigInt(blocos)] })) + recicladoNaRede;
    if (distribuido > limite) throw new Error(`distribuição ${distribuido} acima do limite do contrato ${limite}: publicação cancelada`);
    if (m.problema) throw new Error(m.problema); // folha que diminuiria ou prova que não confere (fio.js)
    // âncora do histórico: o hash encadeado do último bloco vai junto para o contrato
    const hashBloco = blocos > 0 ? hashDoBlocoN.get(blocos)?.hash : '0x' + '0'.repeat(64);
    if (!hashBloco) throw new Error(`bloco ${blocos} sem hash: publicação cancelada`);

    if ((await leitor.readContract({ ...c, functionName: 'cossignatario' })) !== '0x0000000000000000000000000000000000000000') {
      throw new Error('o cossignatário está ligado no contrato, mas este servidor ainda não sabe pedir a assinatura dele: publicação suspensa');
    }
    const args = [BigInt(blocos), distribuido, m.raiz, hashBloco, '0x'];
    await leitor.simulateContract({ ...c, functionName: 'publicar', args, account: escritor.account });

    // grava a pendente ANTES de enviar: se cair daqui em diante, a próxima rodada procura na rede
    const desdeBloco = (await leitorEventos.getBlockNumber({ cacheTime: 0 })).toString();
    gravarFirme(() => gravarPendente.run({ blocos, distribuido: distribuido.toString(), raiz: m.raiz, hash_bloco: hashBloco,
      arvore: m.arvore, desde_bloco: desdeBloco, criada_em: agoraUnix() }));
    // a lista e o banco vão para fora ANTES do envio. Sem a confirmação não envia: como nada saiu daqui,
    // a pendente pode ser apagada sem risco de registro repetido
    let copiado = false;
    try {
      if (await copiarAntesDeEnviar(m.raiz, ultimaNaRede + 1)) {
        // a espera pode ter levado um tempo: a fila da rede tem que ser a mesma de quando o registro foi montado
        const fila = await leitor.readContract({ ...c, functionName: 'fila' });
        if (Number(fila[1]) !== ultimaNaRede) throw new Error(`a fila da rede mudou durante a cópia (era ${ultimaNaRede}, agora ${fila[1]}): o registro não foi enviado e será montado de novo`);
        if (config.copiaAntesS) await leitor.simulateContract({ ...c, functionName: 'publicar', args, account: escritor.account });
        copiado = true;
      }
    } finally { if (!copiado) apagarPendente.run(); }
    if (!copiado) return null;
    const hash = await escritor.writeContract({ ...c, functionName: 'publicar', args });
    gravarFirme(() => gravarTxPendente.run(hash));
    console.log(`registro enviado: tx ${hash} (${blocos} blocos, ${m.folhas} endereços); esperando ${config.confirmacoes} confirmação(ões)`);
    try {
      await leitor.waitForTransactionReceipt({ hash, confirmations: config.confirmacoes, timeout: config.reciboTimeoutS * 1000 });
    } catch (e) {
      console.error(`o recibo de ${hash} ainda não veio (${e.shortMessage || e.message}): fica pendente e é conferido de novo em 30 s`);
      return null;
    }
    const r = await resolverPendente();
    return typeof r === 'number' ? r : null;
  } finally {
    publicando = false;
  }
}

/** Na partida: compara o banco com a rede e avisa no log se divergir (o vigia também avisa). */
export async function conferirNaPartida() {
  if (!ativo) return;
  const maxFila = Number(await leitor.readContract({ ...c, functionName: 'MAX_FILA' }));
  if (maxFila !== MAX_FILA) console.error(`ATENÇÃO: a fila do contrato tem ${maxFila} lugares e o servidor conta ${MAX_FILA}`);
  const { emVigor, esperando, fim, ultimaNaRede } = await acompanharRegistros();
  const ultima = ultimaEpocaStmt.get();
  const p = lerPendente.get();
  const todasNossas = esperando.every((x) => linhaDaEpoca.get(x.epoca)?.raiz.toLowerCase() === x.raiz);
  const igual = ultima && ultima.numero === ultimaNaRede && ultima.raiz.toLowerCase() === fim.raiz && todasNossas;
  if (igual) {
    const fila = esperando.length ? `, ${esperando.length} esperando valer (${esperando.map((x) => x.epoca).join(', ')})` : '';
    console.log(`banco confere com a rede: registro ${emVigor.epoca} em vigor${fila}${p ? ` (há uma publicação pendente, tx ${p.tx || 'sem hash'})` : ''}`);
  } else if (!ultima && ultimaNaRede === 0) {
    console.log('nenhum registro ainda, no banco e na rede');
  } else {
    console.error(`ATENÇÃO: banco no registro ${ultima?.numero ?? 0} e rede com registro ${emVigor.epoca} em vigor e fila até ${ultimaNaRede}${todasNossas ? '' : ' (com proposta que não é deste servidor)'}${p ? `; pendente tx ${p.tx || 'sem hash'}` : ''}. Publicação suspensa até resolver.`);
  }
}

// Registros em formato compacto (fio.js, tarefa "compacto"): 56 bytes por endereço, em ordem, mais os nós
// da árvore no registro em vigor. Procurar um endereço é uma busca binária, com qualquer número de contas.
const compactos = new Map(); // `${numero}:${raiz}` -> { promessa, comNos }
function compacto(e, comNos) {
  const chave = `${e.numero}:${e.raiz}`;
  const tem = compactos.get(chave);
  if (tem && (tem.comNos || !comNos)) return tem.promessa;
  const promessa = pesado('registro', 'compacto', { numero: e.numero, comNos })
    .then((r) => ({ linhas: Buffer.from(r.linhas), nos: r.nos && Buffer.from(r.nos) }));
  const novo = { promessa, comNos };
  compactos.set(chave, novo);
  promessa.catch(() => { if (compactos.get(chave) === novo) compactos.delete(chave); });
  // esquece os registros que não estão mais em vigor nem esperando
  const usados = new Set([emVigorStmt.get(), ...pendentesStmt.all()].filter(Boolean).map((x) => `${x.numero}:${x.raiz}`));
  for (const k of compactos.keys()) if (k !== chave && !usados.has(k)) compactos.delete(k);
  return promessa;
}
/** { total, posicao } do endereço no registro compacto, ou null. */
function procurar(linhas, destino) {
  if (!/^0x[0-9a-f]{40}$/.test(destino)) return null;
  const alvo = Buffer.from(destino.slice(2), 'hex');
  let a = 0, b = linhas.length / 56 - 1;
  while (a <= b) {
    const meio = (a + b) >> 1, i = meio * 56;
    const c = linhas.compare(alvo, 0, 20, i, i + 20);
    if (c === 0) return { total: BigInt('0x' + linhas.toString('hex', i + 20, i + 52)).toString(), posicao: linhas.readUInt32BE(i + 52) };
    if (c < 0) a = meio + 1; else b = meio - 1;
  }
  return null;
}

/** Prova de saque do endereço no registro em vigor (o proposto só serve depois que valer). */
export async function prova(destino) {
  const e = emVigorStmt.get();
  if (!e) return null;
  const { linhas, nos } = await compacto(e, true);
  const achado = procurar(linhas, destino);
  if (!achado) return { epoca: e.numero, raiz: e.raiz, total: '0', prova: null };
  const caminho = [];
  for (let i = achado.posicao; i > 0; i = (i - 1) >> 1) {
    const irmao = i % 2 ? i + 1 : i - 1;
    caminho.push('0x' + nos.toString('hex', irmao * 32, irmao * 32 + 32));
  }
  if (!StandardMerkleTree.verify(e.raiz, ['address', 'uint256'], [destino, achado.total], caminho)) throw new Error(`a prova de ${destino} não confere com o registro ${e.numero}`);
  return { epoca: e.numero, raiz: e.raiz, total: achado.total, prova: caminho };
}

const formatoEpoca = (e) => (e ? { numero: e.numero, blocos: e.blocos, distribuido: e.distribuido, raiz: e.raiz, hashBloco: e.hash_bloco || null, tx: e.tx, criadaEm: e.criada_em, validaEm: e.valida_em ?? e.criada_em } : null);
/** Registro em vigor (o que os saques usam). */
export function ultimaEpoca() {
  return formatoEpoca(emVigorStmt.get());
}
/** O registro mais novo proposto por este servidor que ainda está esperando valer (ou null). */
export function propostaEsperando() {
  const e = ultimaEpocaStmt.get();
  return e && e.valeu === 0 ? formatoEpoca(e) : null;
}

/** Todos os registros propostos por este servidor que ainda esperam valer, do mais antigo ao mais novo. */
export function propostasEsperando() {
  return pendentesStmt.all().map(formatoEpoca);
}

/** Para um endereço: em cada registro que espera, o total dele e quando passa a valer. */
export function liberacoes(destino) {
  return Promise.all(pendentesStmt.all().map(async (e) => ({ registro: e.numero, validaEm: e.valida_em,
    total: procurar((await compacto(e, false)).linhas, destino)?.total || '0' })));
}
