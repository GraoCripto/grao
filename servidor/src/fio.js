// Fio separado (worker_threads) para o que percorre TODAS as contas: montar o registro, conferir as
// provas, gravar a lista pública, ranking e histórico. O fio principal só atende pedidos e fecha os
// minutos: com 50 mil contas essas tarefas levam segundos e antes paravam a mineração.
// Abre o banco SÓ PARA LEITURA: quem grava no banco é sempre o fio principal. Chamado por pesado.js.
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const { banco, chainId, contrato, inicio } = workerData;
const db = new Database(banco, { readonly: true, fileMustExist: true });
db.pragma('busy_timeout = 10000');
const pasta = path.join(path.dirname(path.resolve(banco)), 'registros');
const TIPOS = ['address', 'uint256'];
const arvores = async () => (await import('@openzeppelin/merkle-tree')).StandardMerkleTree;

const arquivoDe = (n) => path.join(pasta, `${Number(n)}.json`);
const lerEpoca = (n) => {
  const e = db.prepare('SELECT * FROM epocas WHERE numero = ?').get(n);
  if (!e) throw new Error(`registro ${n} não está no banco`);
  return e;
};
/** [[endereço, total]] de um registro: da árvore no banco ou, se ela já foi limpa, do arquivo público. */
function folhasDe(e) {
  if (e.arvore) return JSON.parse(e.arvore).values.map(({ value }) => [value[0].toLowerCase(), String(value[1])]);
  return fs.existsSync(arquivoDe(e.numero)) ? JSON.parse(fs.readFileSync(arquivoDe(e.numero), 'utf8')).saldos.map(([d, t]) => [d.toLowerCase(), String(t)]) : null;
}

/** Nenhuma folha diminui. Exceção: a etapa 1 de uma mudança, que nunca fica abaixo do já sacado. */
function conferirFolhas(folhas, ultima) {
  if (!ultima) return null;
  const antes = folhasDe(ultima);
  if (!antes) return `sem as folhas do registro ${ultima.numero} para conferir: publicação cancelada`;
  const novas = new Map(folhas.map(([d, t]) => [d.toLowerCase(), BigInt(t)]));
  const etapa1 = new Map(db.prepare('SELECT conta, lido FROM mudancas WHERE epoca IS NULL').all().map((m) => [m.conta, BigInt(m.lido)]));
  for (const [d, total] of antes) {
    const n = novas.get(d) ?? 0n, t = BigInt(total);
    if (n >= t) continue;
    if (etapa1.has(d) && n >= etapa1.get(d)) continue;
    return `a folha de ${d} cairia de ${t} para ${n}: publicação cancelada`;
  }
  return null;
}

const gravarAtomico = (arq, texto) => { fs.writeFileSync(arq + '.tmp', texto); fs.renameSync(arq + '.tmp', arq); };

const tarefas = {
  /** Monta a árvore dos saldos atuais e confere tudo o que não depende da rede. `problema` = motivo para não publicar. */
  async montar() {
    const Arvore = await arvores();
    const folhas = db.prepare("SELECT destino, total FROM destinos WHERE total != '0'").all().map((d) => [d.destino, d.total]);
    if (!folhas.length) return { folhas: 0 };
    const soma = folhas.reduce((s, f) => s + BigInt(f[1]), 0n);
    const arvore = Arvore.of(folhas, TIPOS);
    let problema = conferirFolhas(folhas, db.prepare('SELECT * FROM epocas ORDER BY numero DESC LIMIT 1').get());
    // confere a prova de cada folha contra a raiz, com a verificação estática (sem usar o estado da árvore)
    if (!problema) {
      for (const [i, v] of arvore.entries()) {
        if (!Arvore.verify(arvore.root, TIPOS, v, arvore.getProof(i))) { problema = `a prova de ${v[0]} não confere com a raiz: publicação cancelada`; break; }
      }
    }
    return { folhas: folhas.length, soma: soma.toString(), raiz: arvore.root, arvore: JSON.stringify(arvore.dump()), problema };
  },

  /** Registro em formato compacto para o fio principal procurar um endereço sem carregar a árvore:
   *  linhas de 56 bytes em ordem de endereço (endereço 20 | total 32 | posição na árvore 4) e, para o
   *  registro em vigor, os nós da árvore (32 bytes cada). */
  async compacto({ numero, comNos }) {
    const e = lerEpoca(numero);
    let dump = e.arvore ? JSON.parse(e.arvore) : null;
    if (!dump) {
      const folhas = folhasDe(e);
      if (!folhas) throw new Error(`sem as folhas do registro ${numero}`);
      dump = (await arvores()).of(folhas, TIPOS).dump();
    }
    if (dump.tree[0].toLowerCase() !== e.raiz.toLowerCase()) throw new Error(`a árvore do registro ${numero} não bate com a raiz dele`);
    const ordem = dump.values.map((v) => [v.value[0].slice(2).toLowerCase(), v]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const linhas = Buffer.from(new ArrayBuffer(ordem.length * 56));
    ordem.forEach(([d, v], i) => {
      linhas.write(d, i * 56, 'hex');
      linhas.write(BigInt(v.value[1]).toString(16).padStart(64, '0'), i * 56 + 20, 'hex');
      linhas.writeUInt32BE(v.treeIndex, i * 56 + 52);
    });
    let nos = null;
    if (comNos) {
      nos = Buffer.from(new ArrayBuffer(dump.tree.length * 32));
      dump.tree.forEach((h, i) => nos.write(h.slice(2), i * 32, 'hex'));
    }
    return { linhas: linhas.buffer, nos: nos && nos.buffer };
  },

  /** Grava registros/<n>.json (e ultimo.json, se for o registro em vigor). */
  exportar({ numero }) {
    const e = lerEpoca(numero);
    const saldos = folhasDe(e).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const desde = Number(db.prepare("SELECT valor FROM estado WHERE chave = 'diario_desde_registro'").get()?.valor || 0) || null;
    const v2 = desde !== null && numero >= desde;
    const publico = {
      formato: v2 ? 'grao-registro-v2' : 'grao-registro-v1',
      explicacao: 'Lista de quem tem direito a sacar quanto GRAO (em unidades de 10^-18), acumulado desde o início. A raiz de Merkle destes saldos (StandardMerkleTree, folhas [address, uint256]) é a gravada no contrato.',
      chainId,
      contrato: contrato || null,
      registro: e.numero,
      blocos: e.blocos,
      distribuido: e.distribuido,
      raiz: e.raiz,
      hashBloco: e.hash_bloco || null, // hash do bloco número `blocos`, gravado no contrato junto
      tx: e.tx, // transação que propôs este registro
      criadoEm: e.criada_em,
      ...(e.valida_em ? { validaEm: e.valida_em } : {}), // a partir de quando vale (versão 3 do contrato)
      saldos,
      // v2: tudo o que mudou quem recebe o quê desde o registro anterior, em ordem (ver servidor/src/diario.js).
      // Com os blocos + este diário + os eventos da rede, a raiz pode ser refeita do zero (comum/conferir.js).
      ...(v2 ? { diario: db.prepare('SELECT dados FROM diario WHERE epoca = ? ORDER BY id').all(numero).map((r) => JSON.parse(r.dados)) } : {}),
    };
    const texto = JSON.stringify(publico, null, 1) + '\n';
    fs.mkdirSync(pasta, { recursive: true });
    gravarAtomico(arquivoDe(numero), texto);
    const vigor = db.prepare('SELECT numero FROM epocas WHERE valeu = 1 ORDER BY numero DESC LIMIT 1').get();
    if (vigor && vigor.numero === numero) gravarAtomico(path.join(pasta, 'ultimo.json'), texto);
    return true;
  },

  /** Grava propostas/<raiz>.json a partir da publicação pendente, antes do envio (propostas.js). É o mesmo
   *  formato do registro público, ainda sem transação: serve na página de saque de emergência. */
  exportarProposta({ registro }) {
    const p = db.prepare('SELECT * FROM publicacao_pendente WHERE id = 1').get();
    if (!p) throw new Error('não há publicação pendente para copiar');
    const saldos = JSON.parse(p.arvore).values.map(({ value }) => [value[0].toLowerCase(), String(value[1])]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const texto = JSON.stringify({
      formato: 'grao-registro-v2', situacao: 'copiado antes do envio à rede', chainId, contrato: contrato || null,
      registro, blocos: p.blocos, distribuido: p.distribuido, raiz: p.raiz, hashBloco: p.hash_bloco, tx: null, criadoEm: p.criada_em, saldos,
      diario: db.prepare('SELECT dados FROM diario WHERE epoca IS NULL ORDER BY id').all().map((r) => JSON.parse(r.dados)),
    }, null, 1) + '\n';
    const dir = path.join(path.dirname(pasta), 'propostas');
    fs.mkdirSync(dir, { recursive: true });
    gravarAtomico(path.join(dir, `${p.raiz}.json`), texto);
    return true;
  },

  /** As contas em ordem de total (até `limite`) e a soma do minerado de todas. */
  ranking({ limite }) {
    return db.transaction(() => {
      const ultimo = Number(db.prepare("SELECT valor FROM estado WHERE chave = 'ultimo_bloco'").get()?.valor || 0);
      const fechado = db.prepare('SELECT fechado_em FROM blocos WHERE numero = ?');
      const contas = db.prepare('SELECT conta, total, reciclado, blocos, primeiro_bloco, ultimo_bloco FROM contas').all();
      for (const c of contas) c.soma = BigInt(c.total) + BigInt(c.reciclado);
      contas.sort((a, b) => (b.soma > a.soma ? 1 : b.soma < a.soma ? -1 : 0));
      return contas.slice(0, limite).map((r) => ({ conta: r.conta, total: r.soma.toString(), blocos: r.blocos,
        primeiroBloco: r.primeiro_bloco, ultimoBloco: r.ultimo_bloco, dias: 0,
        // online: entrou em algum dos 3 últimos blocos; ultimaVez: quando fechou o último bloco em que ele entrou
        online: r.ultimo_bloco >= ultimo - 2, ultimaVez: fechado.get(r.ultimo_bloco)?.fechado_em ?? null }));
    })();
  },

  /** Quanto cada carteira ainda tem para sacar (página /a-sacar), do maior para o menor.
   *  acumulado: tudo o que já foi minerado para ela, inclusive o que ainda não entrou em registro;
   *  pronto: está no registro em vigor e ainda não saiu; esperando: o resto. */
  aSacar() {
    return db.transaction(() => {
      const ultimo = Number(db.prepare("SELECT valor FROM estado WHERE chave = 'ultimo_bloco'").get()?.valor || 0);
      const fechado = db.prepare('SELECT fechado_em FROM blocos WHERE numero = ?');
      const carteiras = new Map();
      const de = (d) => {
        if (!carteiras.has(d)) carteiras.set(d, { acumulado: 0n, registrado: 0n, sacado: 0n, ultimoBloco: 0 });
        return carteiras.get(d);
      };
      for (const d of db.prepare('SELECT destino, total FROM destinos').all()) de(d.destino).acumulado += BigInt(d.total);
      for (const c of db.prepare('SELECT conta, total, reciclado, atribuido, destino, ultimo_bloco FROM contas').all()) {
        const x = de(c.destino || c.conta);
        x.acumulado += BigInt(c.total) + BigInt(c.reciclado) - BigInt(c.atribuido); // ainda fora de qualquer registro
        x.ultimoBloco = Math.max(x.ultimoBloco, c.ultimo_bloco || 0);
      }
      const vigor = db.prepare('SELECT * FROM epocas WHERE valeu = 1 ORDER BY numero DESC LIMIT 1').get();
      for (const [d, t] of (vigor && folhasDe(vigor)) || []) de(d).registrado = BigInt(t);
      // o evento traz o total já sacado pela conta: vale o maior
      for (const s of db.prepare('SELECT conta, total FROM saques').all()) { const x = de(s.conta), t = BigInt(s.total); if (t > x.sacado) x.sacado = t; }
      let total = 0n, pronto = 0n;
      const lista = [];
      for (const [conta, x] of carteiras) {
        const falta = x.acumulado - x.sacado;
        if (falta <= 0n) continue;
        let p = x.registrado - x.sacado;
        p = p < 0n ? 0n : p > falta ? falta : p;
        total += falta; pronto += p;
        lista.push({ conta, falta, pronto: p, sacado: x.sacado, online: x.ultimoBloco > 0 && x.ultimoBloco >= ultimo - 2, ultimaVez: fechado.get(x.ultimoBloco)?.fechado_em ?? null });
      }
      lista.sort((a, b) => (b.falta > a.falta ? 1 : b.falta < a.falta ? -1 : 0));
      return {
        total: total.toString(), pronto: pronto.toString(), esperando: (total - pronto).toString(), carteiras: lista.length,
        lista: lista.slice(0, 5000).map((l) => ({ ...l, falta: l.falta.toString(), pronto: l.pronto.toString(), esperando: (l.falta - l.pronto).toString(), sacado: l.sacado.toString() })),
      };
    })();
  },

  mineradores24h({ desde }) {
    return db.prepare('SELECT COUNT(DISTINCT cid) AS n FROM trab WHERE bloco > ?').get(desde).n;
  },

  /** Trabalho por dia (gráfico da Transparência) e em quantos dias diferentes cada conta minerou (medalhas). */
  historico({ dificMin }) {
    const mineradores = new Map(db.prepare('SELECT b.minuto / 1440 AS dia, COUNT(DISTINCT t.cid) AS n FROM trab t JOIN blocos b ON b.numero = t.bloco GROUP BY dia').all().map((r) => [r.dia, r.n]));
    const dias = db.prepare('SELECT minuto / 1440 AS dia, COUNT(*) AS blocos, SUM(peso_total) AS peso FROM blocos GROUP BY dia ORDER BY dia').all().map((r) => ({
      dia: r.dia,
      inicio: inicio + r.dia * 86400,
      blocos: r.blocos,
      mineradores: mineradores.get(r.dia) || 0,
      // força média nos minutos com bloco (hashes por segundo)
      hashrate: r.blocos ? Math.round((r.peso * 2 ** dificMin) / (r.blocos * 60)) : 0,
    }));
    const porConta = db.prepare('SELECT i.conta, COUNT(DISTINCT b.minuto / 1440) AS dias FROM trab t JOIN blocos b ON b.numero = t.bloco JOIN ids i ON i.id = t.cid GROUP BY t.cid').all().map((r) => [r.conta, r.dias]);
    return { dias, porConta };
  },
};

parentPort.on('message', async ({ id, tarefa, dados }) => {
  try {
    const r = await tarefas[tarefa](dados || {});
    parentPort.postMessage({ id, r }, [r?.linhas, r?.nos].filter(Boolean));
  } catch (e) { parentPort.postMessage({ id, erro: e.message }); }
});
