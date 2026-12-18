// Conferência independente do Grão (auditoria A2, fase 3). Roda no navegador (/conferir) e no
// computador (download/grao-conferir.mjs, só precisa do Node). Não confia no servidor do Grão:
//   - os BLOCOS vêm do servidor, mas o hash encadeado de cada um é refeito aqui e o último hash de
//     cada registro tem que ser igual ao `hashBloco` gravado no contrato (evento Publicado);
//   - os REGISTROS (lista de saldos + diário) vêm do servidor, e a raiz de cada um é refeita aqui e
//     comparada com a do evento Publicado na rede;
//   - os EVENTOS (Proposto, Cancelado, Publicado, Sacado, Pago) e o estado do contrato vêm direto da rede, por uma RPC pública.
// Contrato versão 3: cada registro é PROPOSTO e só vale depois da espera; o guardião pode cancelar. A
// conferência usa as propostas que não foram canceladas, inclusive a que ainda está esperando valer
// (assim qualquer pessoa confere um registro ANTES de ele valer).
// Para cada registro com diário (formato v2), refaz do zero quem recebe quanto: o que cada endereço
// minerou bloco a bloco, a divisão do reciclado, os vínculos assinados e a passagem de saldo das
// identidades ligadas depois. Os registros de antes do diário (v1) são conferidos em parte: raiz,
// âncora, total e soma.
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { createPublicClient, http, parseAbi, parseAbiItem, verifyMessage } from 'viem';
import { recompensaDoBloco, emissaoAte } from './curva.js';
import { hashDoBloco, HASH_ZERO } from './hashbloco.js';
import { compromissoDasShares, pesoDoTrabalho, tDoMinuto, JANELA_HISTORICO } from './trabalho.js';

const EVENTOS = {
  Proposto: parseAbiItem('event Proposto(uint64 indexed epoca, uint64 blocos, uint256 distribuido, bytes32 raiz, bytes32 hashBloco, uint64 validaEm)'),
  Cancelado: parseAbiItem('event Cancelado(uint64 indexed epoca, bytes32 raiz, address por)'),
  Publicado: parseAbiItem('event Publicado(uint64 indexed epoca, uint64 blocos, uint256 distribuido, bytes32 raiz, bytes32 hashBloco)'),
  Sacado: parseAbiItem('event Sacado(address indexed conta, uint256 valor, uint256 total)'),
  Pago: parseAbiItem('event Pago(address indexed pagador, address indexed recebedor, bytes32 indexed ref, uint256 valor, uint256 paraRecebedor, uint256 queimado, uint256 paraMineradores)'),
};
const abi = parseAbi([
  'function raiz() view returns (bytes32)', 'function epoca() view returns (uint64)', 'function blocos() view returns (uint64)',
  'function distribuido() view returns (uint256)', 'function hashBloco() view returns (bytes32)', 'function inicio() view returns (uint256)',
  'function registroEmVigor() view returns (uint64 epoca_, uint64 blocos_, uint256 distribuido_, bytes32 raiz_, bytes32 hashBloco_)',
]);
export const mensagemVinculo = (conta, destino, ordem) =>
  `Grão: enviar o GRAO minerado por ${conta} para ${destino}` + (ordem ? ` (vínculo nº ${ordem})` : '');
const raizDe = (saldos) => (saldos.length ? StandardMerkleTree.of(saldos.map(([c, v]) => [c, v]), ['address', 'uint256']).root : null);
const big = (v) => BigInt(v);
// até 0,000005 GRAO por bloco: alguns passos do último dígito de Math.pow (cada passo dá 0,00000128 GRAO)
const TOLERANCIA_CURVA = 5_000_000_000_000n;
const PEDIDOS_POR_MINUTO = 80;

/**
 * @param {{api:string, rpc:string, desdeBloco?:string|bigint, aoProgresso?:(texto:string)=>void, buscar?:typeof fetch}} op
 * @returns {Promise<{ok:boolean, problemas:string[], avisos:string[], registros:object[], resumo:object}>}
 */
export async function conferir({ api, rpc, desdeBloco, aoProgresso = () => {}, buscar = globalThis.fetch }) {
  api = api.replace(/\/$/, '');
  const problemas = [], avisos = [];
  // o servidor aceita 120 pedidos por minuto por conexão. Aqui vão no máximo 80, para sobrar para quem está
  // minerando na mesma internet; se mesmo assim ele pedir para esperar (429), espera e tenta de novo
  const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const pedidos = []; // horário dos últimos pedidos
  const json = async (caminho) => {
    for (let tentativa = 1; ; tentativa++) {
      while (pedidos.length && pedidos[0] <= Date.now() - 60_000) pedidos.shift();
      if (pedidos.length >= PEDIDOS_POR_MINUTO) {
        aoProgresso('pausa curta para respeitar o limite de pedidos do servidor');
        await dormir(pedidos[0] + 60_000 - Date.now() + 50);
        pedidos.shift();
      }
      pedidos.push(Date.now());
      const r = await buscar(api + caminho);
      if (r.status === 429 && tentativa < 8) {
        aoProgresso('o servidor pediu para esperar; a conferência continua sozinha em instantes');
        await dormir(20_000);
        continue;
      }
      if (!r.ok) throw new Error(`${caminho}: HTTP ${r.status}`);
      return r.json();
    }
  };

  // ---- 1. a rede
  const estado = await json('/api/estado');
  const contrato = estado.contrato;
  if (!contrato) throw new Error('o servidor não informou o contrato');
  const rede = createPublicClient({ transport: http(rpc, { timeout: 30_000, retryCount: 3 }) });
  const ler = (f) => rede.readContract({ address: contrato, abi, functionName: f });
  let [raizRede, epocaRede, inicioRede] = await Promise.all([ler('raiz'), ler('epoca'), ler('inicio')]);
  // versão 3: o registro em vigor conta uma proposta cuja espera já acabou (mesmo antes de alguém efetivar)
  const vig = await ler('registroEmVigor').catch(() => null);
  if (vig) { epocaRede = vig[0]; raizRede = vig[3]; }
  if (Number(inicioRede) !== Number(estado.inicio)) problemas.push(`início diferente: contrato ${inicioRede}, servidor ${estado.inicio}`);
  aoProgresso(`contrato ${contrato}: ${epocaRede} registro(s) na rede`);

  const fim = await rede.getBlockNumber();
  const desde = BigInt(desdeBloco ?? estado.desdeBloco ?? 0);
  if (desde === 0n) avisos.push('o bloco de criação do contrato não foi informado: lendo a rede desde o bloco 0');
  const logs = [];
  let lote = 10_000n;
  for (let de = desde; de <= fim;) {
    const ate = de + lote - 1n < fim ? de + lote - 1n : fim;
    try {
      logs.push(...await rede.getLogs({ address: contrato, events: Object.values(EVENTOS), fromBlock: de, toBlock: ate }));
      de = ate + 1n;
      aoProgresso(`lendo eventos da rede: bloco ${ate} de ${fim}`);
    } catch (e) {
      if (lote <= 200n) throw e;
      lote /= 4n; // a RPC recusou o intervalo: pede pedaços menores
    }
  }
  const ordem = (a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : Number(a.blockNumber - b.blockNumber));
  logs.sort(ordem);
  const publicados = logs.filter((l) => l.eventName === 'Publicado').sort((a, b) => Number(a.args.epoca - b.args.epoca));
  const sacados = logs.filter((l) => l.eventName === 'Sacado');
  const pagos = logs.filter((l) => l.eventName === 'Pago');
  // versão 3: a proposta de cada número que não foi cancelada (a última, se houve cancelamento e nova proposta)
  const v3 = logs.some((l) => l.eventName === 'Proposto') || vig !== null;
  let registrosNaRede = publicados, esperando = [];
  if (v3) {
    const porNumero = new Map();
    for (const l of logs) {
      if (l.eventName === 'Proposto') porNumero.set(Number(l.args.epoca), l);
      else if (l.eventName === 'Cancelado') {
        const p = porNumero.get(Number(l.args.epoca));
        if (p && p.args.raiz === l.args.raiz) porNumero.delete(Number(l.args.epoca));
        avisos.push(`o registro ${l.args.epoca} (raiz ${l.args.raiz}) foi cancelado por ${l.args.por} e não vale`);
      }
    }
    registrosNaRede = [...porNumero.values()].sort((a, b) => Number(a.args.epoca - b.args.epoca));
    registrosNaRede.forEach((p, i) => { if (Number(p.args.epoca) !== i + 1) problemas.push(`falta a proposta do registro ${i + 1}`); });
    // versão 4: depois do registro em vigor pode haver uma FILA de propostas esperando valer
    if (registrosNaRede.length >= Number(epocaRede)) {
      esperando = registrosNaRede.slice(Number(epocaRede));
      for (const e of esperando) {
        avisos.push(`o registro ${e.args.epoca} está proposto e só vale em ${new Date(Number(e.args.validaEm) * 1000).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) + ' (Brasília)'}: ele também foi conferido aqui, antes de valer`);
      }
    } else {
      problemas.push(`o contrato diz ${epocaRede} registros em vigor e há só ${registrosNaRede.length} propostas não canceladas`);
    }
    for (const pub of publicados) {
      const p = porNumero.get(Number(pub.args.epoca));
      if (!p || p.args.raiz !== pub.args.raiz) problemas.push(`o registro ${pub.args.epoca} passou a valer com a raiz ${pub.args.raiz}, que não é a da proposta`);
    }
  } else if (BigInt(publicados.length) !== epocaRede) problemas.push(`o contrato diz ${epocaRede} registros e há ${publicados.length} eventos Publicado`);
  const sacadoAte = (conta, bloco) => sacados.filter((s) => s.args.conta.toLowerCase() === conta && s.blockNumber <= bloco).reduce((m, s) => (s.args.total > m ? s.args.total : m), 0n);
  const pagoAosMineradoresAte = (bloco) => pagos.filter((p) => p.blockNumber <= bloco).reduce((t, p) => t + p.args.paraMineradores, 0n);

  // ---- 2. os registros
  const registros = [];
  for (const ev of registrosNaRede) {
    const n = Number(ev.args.epoca);
    registros.push({ ev, r: await json(`/api/registros/${n}.json`) });
    aoProgresso(`registro ${n} baixado`);
  }
  // todos os blocos até agora: os registrados têm âncora na rede; os seguintes, só o hash encadeado
  const ultimoBloco = Math.max(Number(estado.blocos) || 0, ...registros.map((x) => Number(x.r.blocos)));

  // ---- 3. os blocos: hash encadeado, recompensa e divisão
  const blocos = [];
  for (let de = 1; de <= ultimoBloco; de += 1000) {
    blocos.push(...await json(`/api/conferir/blocos?de=${de}&ate=${Math.min(ultimoBloco, de + 999)}`));
    aoProgresso(`blocos baixados: ${blocos.length} de ${ultimoBloco}`);
  }
  const hashes = [HASH_ZERO];
  let minutoAnterior = -1, blocosOk = 0, blocosComTrabalho = 0, primeiroComTrabalho = null;
  let somaRecompensas = 0n, somaEstourou = false; const arredondados = [];
  const historico = new Map(); // conta -> [[minuto, peso]] em ordem de bloco: para refazer o `t` dado pelo servidor
  const dificMin = Number(estado.dificMin);
  // se o servidor mentir sobre este minuto, os `t` dos blocos deixam de bater e aparecem como problema
  const quedaDesde = Number.isInteger(estado.dificQuedaDesde) ? estado.dificQuedaDesde : null;
  for (let i = 0; i < blocos.length; i++) {
    const [numero, minuto, desafio, recompensa, hash, trabalho, compromisso, shares] = blocos[i];
    if (numero !== i + 1) { problemas.push(`faltou o bloco ${i + 1}`); break; }
    if (minuto <= minutoAnterior) problemas.push(`bloco ${numero}: minuto ${minuto} não é depois do anterior (${minutoAnterior})`);
    minutoAnterior = minuto;
    {
      // A curva usa Math.pow, e motores JavaScript diferentes (o Node 20 do servidor, o Chrome novo) podem
      // errar o último dígito dele: um bloco sai 0,00000128 GRAO para menos e o seguinte o mesmo para mais.
      // Aceita essa diferença mínima por bloco, mas a SOMA até aqui nunca pode passar da curva.
      const r = big(recompensa), curva = recompensaDoBloco(numero), dif = r > curva ? r - curva : curva - r;
      somaRecompensas += r;
      if (dif > TOLERANCIA_CURVA) problemas.push(`bloco ${numero}: recompensa ${recompensa} diferente da curva ${curva}`);
      else if (dif > 0n) arredondados.push(numero);
      if (!somaEstourou && somaRecompensas > emissaoAte(numero) + TOLERANCIA_CURVA && (somaEstourou = true)) problemas.push(`bloco ${numero}: a soma das recompensas (${somaRecompensas}) passa da curva (${emissaoAte(numero)})`);
    }
    const pesoTotal = trabalho.reduce((s, [, p]) => s + p, 0);
    const linhas = trabalho.map(([conta, peso]) => ({ conta, peso, ganho: (big(recompensa) * big(peso)) / big(pesoTotal) }));
    // fase 4: o trabalho de cada minerador, share por share (compromisso dentro do hash do bloco)
    if (compromisso) {
      primeiroComTrabalho ??= numero;
      if (conferirTrabalhoDoBloco({ numero, minuto, desafio, trabalho, compromisso, shares })) blocosComTrabalho++;
    } else if (primeiroComTrabalho !== null) problemas.push(`bloco ${numero}: sem o compromisso das shares, mas os blocos desde o ${primeiroComTrabalho} têm`);
    for (const [conta, peso] of trabalho) { if (!historico.has(conta)) historico.set(conta, []); historico.get(conta).push([minuto, peso]); }
    const h = hashDoBloco({ numero, minuto, desafio, recompensa, anterior: hashes[i], trabalho: linhas, compromisso });
    if (h !== hash) problemas.push(`bloco ${numero}: o hash refeito (${h}) não é o publicado (${hash})`);
    hashes.push(h);
    blocos[i] = { numero, linhas };
    blocosOk++;
  }
  if (arredondados.length) avisos.push(`${arredondados.length} blocos (${arredondados.slice(0, 8).join(', ')}${arredondados.length > 8 ? '…' : ''}) têm recompensa diferente da curva calculada aqui em até 0,000005 GRAO: é arredondamento de Math.pow, que muda um pouco entre motores JavaScript (o servidor usa Node 20). A soma das recompensas foi conferida e não passa da curva`);
  aoProgresso(`${blocosOk} blocos conferidos (hash, curva e divisão)${blocosComTrabalho ? `; trabalho conferido share por share em ${blocosComTrabalho}` : ''}`);

  function conferirTrabalhoDoBloco({ numero, minuto, desafio, trabalho, compromisso, shares }) {
    const antes = problemas.length;
    if (!Array.isArray(shares)) { problemas.push(`bloco ${numero}: o servidor não mandou as shares`); return false; }
    const c = compromissoDasShares(shares.map(([conta, t, nonces]) => ({ conta, t, nonces })));
    if (c !== compromisso) problemas.push(`bloco ${numero}: o compromisso refeito das shares (${c}) não é o do bloco (${compromisso})`);
    const pesoDe = new Map(trabalho.map(([conta, peso]) => [conta, peso]));
    if (shares.length !== pesoDe.size) problemas.push(`bloco ${numero}: ${shares.length} mineradores nas shares e ${pesoDe.size} no trabalho`);
    for (const [conta, t, nonces] of shares) {
      // o `t` tem que ser o que o servidor daria pelo histórico público do endereço
      const h = historico.get(conta) || [];
      const recentes = [];
      for (let k = h.length - 1; k >= 0 && recentes.length < JANELA_HISTORICO.blocos; k--) {
        const [m, p] = h[k];
        if (m >= minuto - JANELA_HISTORICO.de && m <= minuto - JANELA_HISTORICO.ate) recentes.push([m, p]);
        else if (m < minuto - JANELA_HISTORICO.de) break;
      }
      const tCerto = tDoMinuto({ dificMin, minuto, recentes, quedaDesde });
      if (t !== tCerto) problemas.push(`bloco ${numero}: ${conta} minerou com t=${t}, mas o histórico dá t=${tCerto}`);
      const r = pesoDoTrabalho({ desafio, conta, t, nonces, dificMin });
      if (r.erro) problemas.push(`bloco ${numero}: share de ${conta} inválida (${r.erro})`);
      else if (r.peso !== pesoDe.get(conta)) problemas.push(`bloco ${numero}: ${conta} tem peso ${pesoDe.get(conta)}, mas as shares valem ${r.peso}`);
    }
    return problemas.length === antes;
  }

  // minerado e peso acumulados por endereço, avançando bloco a bloco conforme o diário pede
  const minerado = new Map(), pesoAcum = new Map();
  let ponteiro = 0;
  const fotosPeso = new Map([[0, new Map()]]);
  const avancar = (ate) => {
    if (ate > blocos.length) { problemas.push(`o diário cita o bloco ${ate}, mas só há ${blocos.length}`); ate = blocos.length; }
    while (ponteiro < ate) {
      for (const l of blocos[ponteiro].linhas) {
        minerado.set(l.conta, (minerado.get(l.conta) || 0n) + l.ganho);
        pesoAcum.set(l.conta, (pesoAcum.get(l.conta) || 0n) + big(l.peso));
      }
      ponteiro++;
    }
  };
  const fotografar = (b) => { avancar(b); if (!fotosPeso.has(b)) fotosPeso.set(b, new Map(pesoAcum)); };

  // ---- 4. cada registro
  const saida = [];
  let anterior = null; // { saldos, distribuido, blocos }
  let estadoV2 = null; // reconstrução: destinos, atribuido, reciclado, destino, mudancas, recicladoDistribuido, blocosPublicados
  for (const { ev, r } of registros) {
    const n = Number(ev.args.epoca);
    const ver = [];
    const conferido = (nome, ok, detalhe = '') => { ver.push({ nome, ok, detalhe }); if (!ok) problemas.push(`registro ${n}: ${nome}${detalhe ? ' — ' + detalhe : ''}`); };
    const saldos = r.saldos.map(([c, v]) => [c.toLowerCase(), String(v)]);
    const soma = saldos.reduce((s, [, v]) => s + big(v), 0n);
    const raiz = raizDe(saldos);
    conferido('raiz refeita dos saldos = raiz na rede', raiz === ev.args.raiz, raiz === ev.args.raiz ? raiz : `refeita ${raiz}, rede ${ev.args.raiz}`);
    conferido('blocos = os da rede', big(r.blocos) === ev.args.blocos, `${r.blocos}`);
    conferido('total = o da rede', big(r.distribuido) === ev.args.distribuido, `${r.distribuido}`);
    conferido('transação = a do evento', String(r.tx).toLowerCase() === ev.transactionHash.toLowerCase(), ev.transactionHash);
    const hb = hashes[Number(r.blocos)];
    conferido(`hash do bloco ${r.blocos} refeito = âncora na rede`, hb === ev.args.hashBloco, ev.args.hashBloco);
    conferido('total ≤ curva até este bloco + reciclado', big(r.distribuido) <= emissaoAte(Number(r.blocos)) + pagoAosMineradoresAte(ev.blockNumber));
    const esperadoDistribuido = anterior && big(anterior.distribuido) > soma ? big(anterior.distribuido) : soma;
    conferido('total = soma dos saldos (ou o anterior, que nunca diminui)', big(r.distribuido) === esperadoDistribuido, `soma ${soma}`);
    if (anterior) conferido('blocos não diminuíram', Number(r.blocos) >= Number(anterior.blocos));

    if (!r.diario) {
      // v1: sem diário, a divisão não pode ser refeita; confere a soma contra o minerado
      fotografar(Number(r.blocos));
      let mineradoAte = 0n; for (const v of minerado.values()) mineradoAte += v;
      const reciclado = pagoAosMineradoresAte(ev.blockNumber);
      conferido('soma dos saldos ≤ minerado nos blocos + reciclado', soma <= mineradoAte + reciclado, `soma ${soma}, minerado ${mineradoAte}`);
      avisos.push(`registro ${n} é do formato antigo (v1, sem diário): raiz, âncora e totais conferidos, mas não a divisão por endereço`);
      saida.push({ numero: n, formato: 'v1', verificacoes: ver });
      anterior = { saldos, distribuido: r.distribuido, blocos: r.blocos };
      continue;
    }

    // v2: refaz a divisão a partir do diário
    for (const linha of r.diario) {
      const L = (nome, ok, detalhe) => conferido(`diário/${linha.t}: ${nome}`, ok, detalhe);
      if (linha.t === 'inicio') {
        fotografar(linha.blocosPublicados);
        estadoV2 = {
          destinos: new Map(linha.destinos.map(([d, v]) => [d, big(v)])),
          atribuido: new Map(linha.contas.map(([c, , , a]) => [c, big(a)])),
          reciclado: new Map(linha.contas.map(([c, , rec]) => [c, big(rec)])),
          destino: new Map(linha.contas.filter(([c, , , , d]) => d && d !== c).map(([c, , , , d]) => [c, d])),
          mudancas: new Map(linha.mudancas.map(([c, valor, lido]) => [c, { valor: big(valor), lido: big(lido) }])),
          recicladoDistribuido: big(linha.recicladoDistribuido),
          blocosPublicados: linha.blocosPublicados,
          ordem: new Map(),
        };
        // o ponto de partida tem que ser o último registro antigo, e o já atribuído tem que ser o minerado
        const antes = anterior ? anterior.saldos.map(([d, v]) => `${d}:${v}`).join(',') : '';
        L('saldos de partida = os do registro anterior', antes === [...estadoV2.destinos].sort().map(([d, v]) => `${d}:${v}`).join(','));
        L('blocos de partida = os do registro anterior', linha.blocosPublicados === Number(anterior?.blocos || 0));
        for (const [c, a] of estadoV2.atribuido) {
          const devido = (minerado.get(c) || 0n) + estadoV2.reciclado.get(c);
          if (a !== devido) L(`já atribuído a ${c} = minerado até o bloco ${linha.blocosPublicados}`, false, `${a} ≠ ${devido}`);
        }
        continue;
      }
      if (!estadoV2) { L('diário sem ponto de partida', false); break; }
      const E = estadoV2;
      if (linha.t === 'vinculo') {
        const ultima = E.ordem.get(linha.conta) || 0;
        const esperada = linha.assinatura === null ? mensagemVinculo(linha.conta, linha.destino) : mensagemVinculo(linha.conta, linha.destino, linha.ordem === 1 && linha.mensagem === mensagemVinculo(linha.conta, linha.destino) ? undefined : linha.ordem);
        L(`vínculo nº ${linha.ordem} de ${linha.conta}: número seguinte ao anterior`, linha.ordem === ultima + 1);
        L(`vínculo nº ${linha.ordem} de ${linha.conta}: mensagem`, linha.mensagem === esperada, linha.mensagem);
        if (linha.assinatura === null) {
          avisos.push(`vínculo de ${linha.conta} → ${linha.destino} é de antes da fase 3: a assinatura foi conferida pelo servidor na hora, mas não foi guardada`);
        } else {
          const ok = await verifyMessage({ address: linha.conta, message: linha.mensagem, signature: linha.assinatura }).catch(() => false);
          L(`vínculo nº ${linha.ordem} de ${linha.conta}: assinatura da própria identidade`, ok);
        }
        E.ordem.set(linha.conta, linha.ordem);
        E.destino.set(linha.conta, linha.destino);
      } else if (linha.t === 'reciclado') {
        L('já distribuído antes = o que o diário acumulou', big(linha.antes) === E.recicladoDistribuido, `${linha.antes}`);
        L('desde = blocos do último registro', linha.desde === E.blocosPublicados, `${linha.desde}`);
        L('reciclado lido ≤ o que os pagamentos mandaram aos mineradores até este registro', big(linha.naRede) <= pagoAosMineradoresAte(ev.blockNumber));
        const base = fotosPeso.get(linha.desde);
        avancar(linha.ate);
        const pesos = [...pesoAcum].map(([c, p]) => [c, p - (base?.get(c) || 0n)]).filter(([, p]) => p > 0n);
        const pt = pesos.reduce((s, [, p]) => s + p, 0n);
        L('peso total do período', pt === big(linha.pesoTotal), `${pt}`);
        const novo = big(linha.naRede) - big(linha.antes);
        const partes = pesos.map(([c, p]) => [c, (novo * p) / pt]).filter(([, v]) => v > 0n);
        const igual = partes.length === linha.partes.length && partes.every(([c, v]) => linha.partes.some(([c2, v2]) => c2 === c && big(v2) === v));
        L('divisão do reciclado refeita = a do diário', igual);
        for (const [c, v] of linha.partes) { E.reciclado.set(c, (E.reciclado.get(c) || 0n) + big(v)); E.recicladoDistribuido += big(v); }
      } else if (linha.t === 'atribuicao') {
        avancar(linha.ate);
        const vistas = new Set();
        for (const [c, d, v] of linha.linhas) {
          vistas.add(c);
          const devido = (minerado.get(c) || 0n) + (E.reciclado.get(c) || 0n) - (E.atribuido.get(c) || 0n);
          L(`${c} recebeu o que minerou até o bloco ${linha.ate}`, big(v) === devido, `${v} ≠ ${devido}`);
          L(`${c} foi para o destino certo`, d === (E.destino.get(c) || c), `${d}`);
          E.atribuido.set(c, (E.atribuido.get(c) || 0n) + big(v));
          E.destinos.set(d, (E.destinos.get(d) || 0n) + big(v));
        }
        for (const [c, m] of minerado) {
          if (vistas.has(c)) continue;
          const falta = m + (E.reciclado.get(c) || 0n) - (E.atribuido.get(c) || 0n);
          if (falta > 0n) L(`${c} ficou sem receber ${falta}`, false);
        }
      } else if (linha.t === 'etapa1') {
        const d = E.destino.get(linha.conta);
        L(`${linha.conta} está ligada a outra carteira`, Boolean(d && d !== linha.conta));
        L(`folha de ${linha.conta} = a reconstruída`, big(linha.folha) === (E.destinos.get(linha.conta) || 0n), linha.folha);
        L(`sacado lido de ${linha.conta} ≤ o sacado na rede até este registro`, big(linha.sacado) <= sacadoAte(linha.conta, ev.blockNumber));
        E.destinos.set(linha.conta, big(linha.sacado));
        E.mudancas.set(linha.conta, { valor: big(linha.folha), lido: big(linha.sacado) });
      } else if (linha.t === 'etapa2') {
        const m = E.mudancas.get(linha.conta);
        L(`${linha.conta} tinha a etapa 1 feita`, Boolean(m && m.valor === big(linha.valor) && m.lido === big(linha.lido)));
        L(`sacado de ${linha.conta} = o da rede (final depois da etapa 1)`, big(linha.sacado) === sacadoAte(linha.conta, ev.blockNumber), linha.sacado);
        const sacou = big(linha.sacado) - big(linha.lido);
        if (sacou > 0n) E.destinos.set(linha.conta, (E.destinos.get(linha.conta) || 0n) + sacou);
        const destino = E.destino.get(linha.conta);
        const resto = big(linha.valor) - big(linha.sacado);
        const restoCerto = resto > 0n && destino && destino !== linha.conta ? resto : 0n;
        L(`resto de ${linha.conta} = valor − sacado`, big(linha.resto) === restoCerto, linha.resto);
        L(`resto de ${linha.conta} foi para a carteira ligada`, linha.destino === destino);
        if (restoCerto > 0n) E.destinos.set(destino, (E.destinos.get(destino) || 0n) + restoCerto);
        E.mudancas.delete(linha.conta);
      } else {
        L(`linha de tipo desconhecido`, false);
      }
    }
    if (estadoV2) {
      const refeitos = [...estadoV2.destinos].filter(([, v]) => v !== 0n).map(([d, v]) => [d, v.toString()]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
      const iguais = refeitos.length === saldos.length && refeitos.every(([d, v], i) => d === saldos[i][0] && v === saldos[i][1]);
      conferido('saldos refeitos do zero (blocos + diário) = os do registro', iguais, iguais ? `${saldos.length} endereços` : diferencas(refeitos, saldos));
      conferido('raiz refeita do zero = raiz na rede', raizDe(refeitos) === ev.args.raiz);
      estadoV2.blocosPublicados = Number(r.blocos);
      fotografar(Number(r.blocos));
    }
    saida.push({ numero: n, formato: 'v2', verificacoes: ver });
    anterior = { saldos, distribuido: r.distribuido, blocos: r.blocos };
  }

  // ---- 5. saques: ninguém sacou mais do que o registro em vigor dava
  for (const s of sacados) {
    // o registro em vigor no saque: o último que passou a valer (Publicado) antes dele na rede
    const ultimoValeu = [...publicados].sort(ordem).reverse().find((p) => ordem(p, s) < 0);
    const vigente = ultimoValeu && registros.find((x) => Number(x.ev.args.epoca) === Number(ultimoValeu.args.epoca));
    const folha = vigente?.r.saldos.find(([c]) => c.toLowerCase() === s.args.conta.toLowerCase());
    if (!vigente || !folha || big(folha[1]) < s.args.total) problemas.push(`saque de ${s.args.conta} (total ${s.args.total}) acima do registro em vigor (tx ${s.transactionHash})`);
  }
  const emVigor = registros.filter((x) => !esperando.includes(x.ev));
  if (emVigor.length) {
    const u = emVigor[emVigor.length - 1];
    if (u.ev.args.raiz !== raizRede) problemas.push(`a raiz em vigor no contrato (${raizRede}) não é a do último registro`);
  }

  return {
    ok: problemas.length === 0,
    problemas,
    avisos,
    registros: saida,
    resumo: { contrato, registros: registros.length, esperando: esperando.length ? { numero: Number(esperando[0].args.epoca), validaEm: Number(esperando[0].args.validaEm) } : null, fila: esperando.map((e) => ({ numero: Number(e.args.epoca), validaEm: Number(e.args.validaEm) })), blocos: blocosOk, blocosComTrabalho, blocosSemAncora: blocosOk - (registros.length ? Number(registros[registros.length - 1].r.blocos) : 0), saques: sacados.length, pagamentos: pagos.length, raizAtual: raizRede, blocoDaRede: fim.toString() },
  };
}

function diferencas(a, b) {
  const ma = new Map(a), mb = new Map(b), d = [];
  for (const k of new Set([...ma.keys(), ...mb.keys()])) if (ma.get(k) !== mb.get(k)) d.push(`${k}: refeito ${ma.get(k) || 0}, registro ${mb.get(k) || 0}`);
  return d.slice(0, 5).join('; ') + (d.length > 5 ? ` (+${d.length - 5})` : '');
}
