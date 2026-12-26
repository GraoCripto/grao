// Fazenda do Grão: o jogo. As regras estão em comum/fazenda.js; aqui o servidor guarda cada fazenda e
// decide tudo (a página só pede). Nada aqui paga GRAO: a colheita rende sacas, que só valem no jogo.
// O GRAO entra por queima (recarga) e some; não volta e não passa de uma fazenda para outra.
import { randomInt } from 'node:crypto';
import { db } from './db.js';
import { config } from './config.js';
import './pagamentos.js';
import { mapaDeApelidos } from './apelidos.js';
import { mineradora, diasMinerados } from './comunidade.js';
import { limparNome, chaveDoNome } from '../../comum/apelido.js';
import { precisaRevisaoComunidade } from '../../comum/comunidade.js';
import { registrarRef, queimadoPara, agora, Recusa } from './queimas.js';
import * as R from '../../comum/fazenda.js';

export const ligada = process.env.FAZENDA === 'ligada';
// primeiro dia da primeira estação (unix). Escolher ao lançar e não mudar.
const INICIO = Number(process.env.FAZENDA_INICIO || config.inicio);

db.exec(`
CREATE TABLE IF NOT EXISTS fazendas (
  conta TEXT PRIMARY KEY,
  criada_em INTEGER NOT NULL,
  ativa_em INTEGER NOT NULL,          -- última vez que o dono fez alguma coisa
  colheitas INTEGER NOT NULL DEFAULT 0,
  descobertas INTEGER NOT NULL DEFAULT 0,
  gasto INTEGER NOT NULL DEFAULT 0,   -- GRAO da recarga já usados
  estado TEXT NOT NULL                -- JSON: sacas, adubo, lotes, sementes, mapa, avisos...
);
CREATE TABLE IF NOT EXISTS fazenda_cafes (
  numero INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,            -- "cor.forma.folha.pinta"
  conta TEXT,                         -- quem descobriu (null: já vinha no jogo)
  pais TEXT,
  nome TEXT,
  chave TEXT UNIQUE,                  -- nome sem acento/maiúscula, para não repetir
  criado_em INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fazenda_semana (semana INTEGER NOT NULL, conta TEXT NOT NULL, sacas INTEGER NOT NULL, PRIMARY KEY (semana, conta)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS fazenda_metas (semana INTEGER PRIMARY KEY, meta INTEGER NOT NULL, batida INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS fazenda_visitas (dia INTEGER NOT NULL, tipo TEXT NOT NULL, de TEXT NOT NULL, para TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (dia, tipo, de, para)) WITHOUT ROWID;
`);

const nasce = db.prepare('INSERT OR IGNORE INTO fazenda_cafes (id, nome, chave, criado_em) VALUES (?, ?, ?, ?)');
nasce.run(R.ARABICA, 'Arábica', chaveDoNome('Arábica'), INICIO);
nasce.run(R.BOURBON, 'Bourbon', chaveDoNome('Bourbon'), INICIO);

const q = {
  uma: db.prepare('SELECT * FROM fazendas WHERE conta = ?'),
  nova: db.prepare('INSERT INTO fazendas (conta, criada_em, ativa_em, estado) VALUES (?, ?, ?, ?)'),
  gravar: db.prepare('UPDATE fazendas SET ativa_em = @ativa_em, colheitas = @colheitas, descobertas = @descobertas, gasto = @gasto, estado = @estado WHERE conta = @conta'),
  lista: db.prepare('SELECT conta, colheitas, descobertas, ativa_em, criada_em FROM fazendas ORDER BY descobertas DESC, colheitas DESC, criada_em LIMIT 50'),
  quantas: db.prepare('SELECT COUNT(*) n, COALESCE(SUM(ativa_em > ?), 0) ativas FROM fazendas'),
  cafe: db.prepare('SELECT * FROM fazenda_cafes WHERE id = ?'),
  cafes: db.prepare('SELECT * FROM fazenda_cafes ORDER BY numero DESC'),
  descobrir: db.prepare('INSERT INTO fazenda_cafes (id, conta, pais, criado_em) VALUES (?, ?, ?, ?)'),
  porChave: db.prepare('SELECT 1 FROM fazenda_cafes WHERE chave = ?'),
  nomear: db.prepare('UPDATE fazenda_cafes SET nome = ?, chave = ? WHERE id = ?'),
  somar: db.prepare('INSERT INTO fazenda_semana (semana, conta, sacas) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET sacas = sacas + excluded.sacas'),
  soma: db.prepare('SELECT COALESCE(SUM(sacas), 0) s, COUNT(*) n FROM fazenda_semana WHERE semana = ?'),
  minhas: db.prepare('SELECT sacas FROM fazenda_semana WHERE semana = ? AND conta = ?'),
  meta: db.prepare('SELECT * FROM fazenda_metas WHERE semana = ?'),
  novaMeta: db.prepare('INSERT OR IGNORE INTO fazenda_metas (semana, meta) VALUES (?, ?)'),
  bater: db.prepare('UPDATE fazenda_metas SET batida = 1 WHERE semana = ?'),
  obras: db.prepare('SELECT COUNT(*) n FROM fazenda_metas WHERE batida = 1'),
  visita: db.prepare('INSERT INTO fazenda_visitas (dia, tipo, de, para, n) VALUES (?, ?, ?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1'),
  doDia: db.prepare('SELECT COALESCE(SUM(n), 0) n FROM fazenda_visitas WHERE dia = ? AND tipo = ? AND de = ?'),
  jaFoi: db.prepare('SELECT 1 FROM fazenda_visitas WHERE dia = ? AND tipo = ? AND de = ? AND para = ?'),
  limpar: db.prepare('DELETE FROM fazenda_visitas WHERE dia < ?'),
};

const sorte = () => randomInt(2 ** 32) / 2 ** 32;
const blocosDe = (conta) => mineradora(conta)?.blocos || 0;
const somaSemente = (e, id, n) => { e.sementes[id] = (e.sementes[id] || 0) + n; if (e.sementes[id] <= 0) delete e.sementes[id]; };
const avisar = (e, a) => { e.avisos = [a, ...e.avisos].slice(0, 12); };

/** Abre a fazenda, anda com o tempo e entrega o que a pessoa ganhou enquanto estava fora. */
function abrir(conta, t) {
  let f = q.uma.get(conta);
  if (!f) {
    q.nova.run(conta, t, t, JSON.stringify({
      sacas: 10, adubo: 3, blocos: blocosDe(conta), sementes: { [R.BOURBON]: 2 }, avisos: [], premios: [], T: R.TERRENO_INICIO, zonas: [], torra: null,
      casa: { x: 1, y: 1, nivel: 1, parede: 0, telhado: 0, porta: 0 },
      lotes: [[6, 5], [7, 5], [8, 5], [6, 6], [7, 6], [8, 6]].map(([x, y]) => ({ x, y })),
      coisas: [{ id: 'arvoremina', x: 7, y: 1 }, { id: 'caminho', x: 3, y: 5 }, { id: 'caminho', x: 4, y: 5 }, { id: 'caminho', x: 5, y: 5 }, { id: 'flores', x: 0, y: 5 }, { id: 'arvore', x: 10, y: 2 }],
    }));
    registrarRef(R.refDaFazenda(conta), 'fazenda');
    f = q.uma.get(conta);
  }
  const e = JSON.parse(f.estado);
  e.lotes = e.lotes.map((l) => (l.c ? R.crescer(l, t) : l));
  // adubo da mineração: um a cada 30 blocos em que a carteira participou
  const novos = blocosDe(conta) - e.blocos;
  const ad = Math.floor(novos / R.BLOCOS_POR_ADUBO);
  if (ad > 0) {
    e.blocos += ad * R.BLOCOS_POR_ADUBO;
    const antes = e.adubo;
    e.adubo = Math.max(antes, Math.min(R.ADUBO_MAX, antes + ad));
    if (e.adubo > antes) avisar(e, { tipo: 'mineracao', n: e.adubo - antes, em: t });
  }
  // prêmio da meta da semana (esta ou a passada)
  const s = R.semanaDe(t);
  for (const x of [s - 1, s]) {
    if (e.premios.includes(x) || !q.meta.get(x)?.batida || !q.minhas.get(x, conta)) continue;
    e.premios = [...e.premios, x].slice(-4);
    e.adubo += R.PREMIO_META;
    avisar(e, { tipo: 'meta', n: R.PREMIO_META, em: t });
  }
  return { ...f, e };
}
const guardar = (f) => q.gravar.run({ conta: f.conta, ativa_em: f.ativa_em, colheitas: f.colheitas, descobertas: f.descobertas, gasto: f.gasto, estado: JSON.stringify(f.e) });

/** Meta da semana: acompanha as pessoas e as sacas da semana anterior. Fica fixa depois de criada. */
function metaDe(s) {
  if (!q.meta.get(s)) q.novaMeta.run(s, Math.max(60, q.soma.get(s - 1).n * 40, Math.round(q.soma.get(s - 1).s * 0.9)));
  return q.meta.get(s);
}

const cafePublico = (c, nomes) => ({ id: c.id, numero: c.numero, nome: c.nome, conta: c.conta, de: c.conta ? nomes[c.conta] || null : null, pais: c.pais ? c.pais.split(' ') : null, em: c.criado_em });
/** O mapa como a página recebe: tempos em segundos que faltam, não em hora certa. */
const mapaPublico = (e, t) => ({
  T: e.T, zonas: e.zonas, casa: e.casa,
  lotes: e.lotes.map((l) => (l.c ? { x: l.x, y: l.y, c: l.c, falta: l.falta, total: R.duracao(l.c), agua: Math.max(0, (l.agua || 0) - t) } : { x: l.x, y: l.y })),
  coisas: e.coisas.map((c) => (R.COISAS[c.id].rende ? { id: c.id, x: c.x, y: c.y, falta: Math.max(0, c.t + R.DIA - t) } : { id: c.id, x: c.x, y: c.y })),
  torra: e.torra && { n: e.torra.n, falta: Math.max(0, e.torra.em - t) },
});

function vila(t) {
  const s = R.semanaDe(t), m = metaDe(s);
  return { semana: s, meta: m.meta, colhidas: q.soma.get(s).s, pessoas: q.soma.get(s).n, batida: Boolean(m.batida), acabaEm: R.fimDaSemana(s), obras: q.obras.get().n };
}

export function geral() {
  const t = agora(), nomes = mapaDeApelidos(), n = q.quantas.get(t - 7 * 86400);
  return {
    agora: t,
    estacao: R.estacaoEm(t, INICIO),
    vila: vila(t),
    fazendas: n.n,
    ativas7dias: n.ativas,
    descobertos: q.cafes.all().length,
    lista: q.lista.all().map((f) => ({ conta: f.conta, nome: nomes[f.conta] || null, colheitas: f.colheitas, descobertas: f.descobertas })),
  };
}
export function catalogo() {
  const nomes = mapaDeApelidos();
  return { total: R.TOTAL_CAFES, lista: q.cafes.all().map((c) => cafePublico(c, nomes)) };
}
export function ver(conta) {
  const c = String(conta).toLowerCase(), t = agora();
  const f = q.uma.get(c);
  if (!f) throw new Recusa('fazenda não encontrada', 404);
  const e = JSON.parse(f.estado);
  e.lotes = e.lotes.map((l) => (l.c ? R.crescer(l, t) : l));
  return { conta: c, nome: mapaDeApelidos()[c] || null, colheitas: f.colheitas, descobertas: f.descobertas, ...mapaPublico(e, t), dias: diasMinerados(c) };
}

function minhaVisao(f, t) {
  const s = R.semanaDe(t), ref = R.refDaFazenda(f.conta), queimado = queimadoPara(ref).grao, { sacas, adubo, sementes, avisos } = f.e;
  const nomes = mapaDeApelidos();
  return {
    conta: f.conta, nome: nomes[f.conta] || null, criador: Boolean(config.criador) && f.conta === config.criador,
    sacas, adubo, sementes, guardados: f.e.guardados || {}, nivel: R.nivelDe(f.colheitas), colheitas: f.colheitas, descobertas: f.descobertas,
    avisos: avisos.map((a) => (a.de ? { ...a, nome: nomes[a.de] || null } : a)),
    ...mapaPublico(f.e, t), dias: diasMinerados(f.conta),
    grao: queimado - f.gasto, queimado, ref,
    semana: q.minhas.get(s, f.conta)?.sacas || 0,
    faltaBlocos: R.BLOCOS_POR_ADUBO - Math.max(0, blocosDe(f.conta) - f.e.blocos),
    ajudasHoje: q.doDia.get(R.diaDe(t), 'ajuda', f.conta).n, presentesHoje: q.doDia.get(R.diaDe(t), 'presente', f.conta).n,
  };
}

const inteiros = (...n) => { if (!n.every(Number.isInteger)) throw new Recusa('lugar inválido no mapa'); };
const lote = (f, c) => {
  inteiros(c.x, c.y);
  const l = f.e.lotes.find((o) => o.x === c.x && o.y === c.y);
  if (!l) throw new Recusa('não tem lote aí');
  return l;
};
const zona = (f, o) => R.zonaDe(o.x, o.y, f.e.T);
const tirarSacas = (f, n) => { if (f.e.sacas < n) throw new Recusa(`faltam ${n - f.e.sacas} sacas`); f.e.sacas -= n; };
function gastar(f, preco) {
  const tem = queimadoPara(R.refDaFazenda(f.conta)).grao - f.gasto;
  if (tem < preco) throw new Recusa(`faltam ${preco - tem} GRAO na fazenda`);
  f.gasto += preco;
}

// cada ação recebe a fazenda aberta e devolve algo a mais para a página (ou nada)
const ACOES = {
  /** { x, y, cafe } ou { todos: true, cafe }: em todos os lotes vazios, até acabar a semente. */
  plantar(f, c, t) {
    const id = String(c.cafe);
    if (!R.genesDe(id)) throw new Recusa('semente desconhecida');
    if (id !== R.ARABICA && !Object.hasOwn(f.e.sementes, id)) throw new Recusa('você não tem essa semente');
    let onde = c.todos === true ? f.e.lotes.filter((l) => !l.c) : [lote(f, c)];
    if (!onde.length) throw new Recusa('não há lote vazio');
    if (onde[0].c) throw new Recusa('esse lote já tem uma planta');
    if (id !== R.ARABICA) { onde = onde.slice(0, f.e.sementes[id]); somaSemente(f.e, id, -onde.length); }
    for (const l of onde) Object.assign(l, { c: id, falta: R.duracao(id), ult: t, agua: 0 });
    return { n: onde.length };
  },
  regar(f, c, t) {
    const seca = (l) => l.c && l.falta && !(l.agua > t);
    if (c.todos !== true) {
      const l = lote(f, c);
      if (!l.c) throw new Recusa('não tem planta nesse lote');
      if (!l.falta) throw new Recusa('já está pronta para colher');
      if (!seca(l)) throw new Recusa('ainda está molhada');
    }
    const onde = c.todos === true ? f.e.lotes.filter(seca) : [lote(f, c)];
    if (!onde.length) throw new Recusa('nenhuma planta precisa de água agora');
    for (const l of onde) l.agua = t + R.regaEm(zona(f, l));
    return { n: onde.length };
  },
  adubar(f, c) {
    const l = lote(f, c);
    if (!l.c || !l.falta) throw new Recusa('não tem planta crescendo nesse lote');
    if (f.e.adubo < 1) throw new Recusa('você não tem adubo');
    f.e.adubo--;
    l.falta = Math.max(0, l.falta - R.ADUBO_S);
  },
  /** Café, frutas e bichos: { x, y } ou { todos: true }. */
  colher(f, c, t) {
    const todos = c.todos === true, pronta = (l) => l.c && !l.falta, rendeu = (o) => R.COISAS[o.id].rende && t >= o.t + R.DIA;
    let pes, bichos;
    if (todos) { pes = f.e.lotes.filter(pronta); bichos = f.e.coisas.filter(rendeu); if (!pes.length && !bichos.length) throw new Recusa('nada pronto para colher agora'); } else {
      inteiros(c.x, c.y);
      const o = f.e.coisas.find((k) => k.x === c.x && k.y === c.y && R.COISAS[k.id].rende);
      if (o) { if (!rendeu(o)) throw new Recusa('ainda não rendeu; volte mais tarde'); pes = []; bichos = [o]; } else {
        const l = lote(f, c);
        if (!l.c) throw new Recusa('não tem planta nesse lote');
        if (l.falta) throw new Recusa('ainda não está pronta');
        pes = [l]; bichos = [];
      }
    }
    let sacas = 0, sementes = 0;
    const cafe = pes[0]?.c || null, lista = [];
    for (const l of pes) {
      const n = R.sacasEm(l.c, zona(f, l));
      sacas += n; lista.push([l.x, l.y, n]);
      if (l.c !== R.ARABICA) { somaSemente(f.e, l.c, 2); sementes += 2; }
      for (const k of ['c', 'falta', 'ult', 'agua']) delete l[k];
    }
    for (const o of bichos) { const n = R.COISAS[o.id].rende * (zona(f, o) === 'pomar' ? 2 : 1); sacas += n; lista.push([o.x, o.y, n]); o.t = t; }
    f.e.sacas += sacas;
    f.colheitas += pes.length;
    const s = R.semanaDe(t), m = metaDe(s);
    q.somar.run(s, f.conta, sacas);
    if (!m.batida && q.soma.get(s).s >= m.meta) q.bater.run(s);
    return { sacas, sementes, cafe, lista, pes: pes.length };
  },
  // ------------------------------------------------------------------ o mapa
  arar(f, c) {
    if (f.e.lotes.length >= R.LOTES_TETO) throw new Recusa('a fazenda chegou ao máximo que o servidor aguenta');
    if (!R.cabe(f.e, c.x, c.y, 1)) throw new Recusa('não cabe aí');
    tirarSacas(f, R.custoLote(f.e.lotes.length));
    f.e.lotes.push({ x: c.x, y: c.y });
  },
  colocar(f, c, t) {
    const id = String(c.item), k = Object.hasOwn(R.COISAS, id) ? R.COISAS[id] : null;
    if (!k || !k.preco) throw new Recusa('isso não está à venda agora');
    if (f.e.coisas.length >= R.LOTES_TETO) throw new Recusa('a fazenda chegou ao máximo que o servidor aguenta');
    const tem = f.e.coisas.filter((o) => o.id === id).length, guardado = f.e.guardados?.[id] || 0;
    if (!R.cabe(f.e, c.x, c.y, k.t)) throw new Recusa('não cabe aí');
    if (guardado) { f.e.guardados[id]--; if (!f.e.guardados[id]) delete f.e.guardados[id]; } else {
      if (k.estacao && k.estacao !== R.estacaoEm(t, INICIO).id) throw new Recusa('isso não está à venda agora');
      if (k.unico && tem) throw new Recusa('você já tem um');
      if (R.nivelDe(f.colheitas) < (k.nivel || 1)) throw new Recusa(`só a partir do nível ${k.nivel}`);
      if (k.moeda === 'grao') gastar(f, k.preco); else tirarSacas(f, R.precoDe(id, tem));
    }
    f.e.coisas.push({ id, x: c.x, y: c.y, ...(k.rende ? { t } : {}) });
    return { guardado: guardado > 0 };
  },
  mover(f, c) {
    inteiros(c.x, c.y, c.px, c.py);
    const b = R.objetoEm(f.e, c.x, c.y);
    if (!b) throw new Recusa('não tem nada aí para mudar de lugar');
    if (b.o.c) throw new Recusa('colha antes de mudar o lote de lugar');
    if (!R.cabe(f.e, c.px, c.py, b.t, b.o)) throw new Recusa('não cabe aí');
    b.o.x = c.px; b.o.y = c.py;
  },
  guardar(f, c) {
    inteiros(c.x, c.y);
    const b = R.objetoEm(f.e, c.x, c.y);
    if (!b || b.tipo !== 'coisa' || !R.COISAS[b.o.id].preco || R.COISAS[b.o.id].rende || b.o.id === 'terreiro') throw new Recusa('isso não dá para guardar, só mudar de lugar');
    f.e.coisas = f.e.coisas.filter((o) => o !== b.o);
    f.e.guardados = { ...f.e.guardados, [b.o.id]: (f.e.guardados?.[b.o.id] || 0) + 1 };
    return { item: b.o.id };
  },
  terreno(f) {
    if (f.e.T >= R.TERRENO_TETO) throw new Recusa('a fazenda chegou ao máximo que o servidor aguenta');
    tirarSacas(f, R.custoTerreno(f.e.T));
    f.e.T += R.TERRENO_PASSO;
  },
  zona(f, c) {
    const id = String(c.zona), z = Object.hasOwn(R.ZONAS, id) ? R.ZONAS[id] : null;
    if (!z) throw new Recusa('área desconhecida');
    if (f.e.zonas.includes(id)) throw new Recusa('essa área já é sua');
    if (f.descobertas < (z.descobertas || 0)) throw new Recusa(`descubra ${z.descobertas} cafés para abrir esta área`);
    tirarSacas(f, z.sacas);
    f.e.zonas.push(id);
  },
  casa(f, c) {
    const k = f.e.casa;
    if (c.ampliar === true) {
      if (k.nivel > R.CASA_CUSTO.length) throw new Recusa('a casa já está no maior tamanho');
      tirarSacas(f, R.CASA_CUSTO[k.nivel - 1]);
      k.nivel++;
      return;
    }
    const cor = [c.parede, c.telhado, c.porta];
    if (!cor.every((n) => Number.isInteger(n) && n >= 0 && n < R.N_TINTAS)) throw new Recusa('cor desconhecida');
    if (cor[0] === k.parede && cor[1] === k.telhado && cor[2] === k.porta) throw new Recusa('a casa já tem essas cores');
    tirarSacas(f, R.PINTURA);
    [k.parede, k.telhado, k.porta] = cor;
  },
  torrar(f, c, t) {
    if (!f.e.coisas.some((o) => o.id === 'terreiro')) throw new Recusa('construa o terreiro primeiro');
    if (f.e.torra) {
      if (t < f.e.torra.em) throw new Recusa('o café ainda está secando');
      const n = R.torrado(f.e.torra.n);
      f.e.sacas += n; f.e.torra = null;
      return { saiu: n };
    }
    if (!Number.isInteger(c.n) || c.n < 2 || c.n > R.torraMax(f.e.lotes.length)) throw new Recusa('quantidade de sacas inválida');
    tirarSacas(f, c.n);
    f.e.torra = { n: c.n, em: t + R.TORRA_S };
    return { entrou: c.n };
  },
  cruzar(f, c, t) {
    const a = String(c.a), b = String(c.b);
    if (!R.genesDe(a) || !R.genesDe(b)) throw new Recusa('semente desconhecida');
    if (a === b) throw new Recusa('escolha dois cafés diferentes');
    for (const x of [a, b]) if (x !== R.ARABICA && !Object.hasOwn(f.e.sementes, x)) throw new Recusa('você não tem essa semente');
    tirarSacas(f, R.SACAS_CRUZAR);
    for (const x of [a, b]) if (x !== R.ARABICA) somaSemente(f.e, x, -1);
    const id = R.cruzar(a, b, sorte);
    somaSemente(f.e, id, id === R.ARABICA ? 0 : 1);
    const novo = !q.cafe.get(id);
    if (novo) { q.descobrir.run(id, f.conta, [a, b].join(' '), t); f.descobertas++; }
    return { cafe: id, novo };
  },
  nomear(f, c) {
    const k = q.cafe.get(String(c.cafe));
    if (!k || k.conta !== f.conta) throw new Recusa('só quem descobriu dá o nome', 403);
    if (k.nome) throw new Recusa('esse café já tem nome');
    const { texto, erro } = limparNome(c.nome);
    if (erro || precisaRevisaoComunidade(texto)) throw new Recusa('esse nome não pode; escolha outro, de 3 a 20 letras');
    const chave = chaveDoNome(texto);
    if (q.porChave.get(chave)) throw new Recusa('já existe um café com esse nome');
    q.nomear.run(texto, chave, k.id);
  },
  comprar(f, c, t) {
    if (c.item === 'adubo') { gastar(f, R.ADUBO_LOJA.preco); f.e.adubo += R.ADUBO_LOJA.qtd; } else if (c.item === 'semente-estacao') {
      const { semente } = R.estacaoEm(t, INICIO);
      gastar(f, R.PRECO_SEMENTE_ESTACAO);
      somaSemente(f.e, semente, R.QTD_SEMENTE_ESTACAO);
      if (!q.cafe.get(semente)) q.descobrir.run(semente, null, null, t);
    } else throw new Recusa('isso não está à venda agora');
  },
  ajudar(f, c, t) {
    const para = String(c.conta).toLowerCase(), dia = R.diaDe(t);
    if (para === f.conta) throw new Recusa('essa é a sua fazenda');
    if (!q.uma.get(para)) throw new Recusa('fazenda não encontrada', 404);
    if (q.jaFoi.get(dia, 'ajuda', f.conta, para)) throw new Recusa('você já ajudou esse vizinho hoje');
    if (q.doDia.get(dia, 'ajuda', f.conta).n >= R.AJUDAS_DIA) throw new Recusa('você já ajudou bastante hoje; volte amanhã');
    const v = abrir(para, t);
    const secas = v.e.lotes.filter((l) => l.c && l.falta && !(l.agua > t)).slice(0, R.AJUDA_PLANTAS);
    if (!secas.length) throw new Recusa('as plantas dele já estão molhadas ou prontas');
    for (const l of secas) l.agua = t + R.regaEm(zona(v, l));
    avisar(v.e, { tipo: 'ajuda', de: f.conta, n: secas.length, em: t });
    guardar(v);
    q.visita.run(dia, 'ajuda', f.conta, para);
    f.e.sacas += 1;
    return { regadas: secas.length };
  },
  presentear(f, c, t) {
    const para = String(c.conta).toLowerCase(), id = String(c.cafe), dia = R.diaDe(t);
    if (para === f.conta) throw new Recusa('essa é a sua fazenda');
    if (!q.uma.get(para)) throw new Recusa('fazenda não encontrada', 404);
    if (!R.genesDe(id) || !Object.hasOwn(f.e.sementes, id)) throw new Recusa('você não tem essa semente');
    if (q.doDia.get(dia, 'presente', f.conta).n >= R.PRESENTES_DIA) throw new Recusa('você já deu 5 presentes hoje; volte amanhã');
    const v = abrir(para, t);
    somaSemente(f.e, id, -1);
    somaSemente(v.e, id, 1);
    avisar(v.e, { tipo: 'presente', de: f.conta, cafe: id, em: t });
    guardar(v);
    q.visita.run(dia, 'presente', f.conta, para);
  },
  // só o criador: tira um nome ruim (quem descobriu pode escolher outro)
  'apagar-nome'(f, c) {
    if (!config.criador || f.conta !== config.criador) throw new Recusa('só o criador do site faz isso', 403);
    const k = q.cafe.get(String(c.cafe));
    if (!k?.conta) throw new Recusa('café não encontrado', 404);
    q.nomear.run(null, null, k.id);
  },
};

const exigir = (eu) => { if (!eu) throw new Recusa('entre com a sua carteira para jogar', 401); };

/** Abrir a própria fazenda. Não conta como jogar: `ativa_em` só muda com uma ação. */
export const minha = db.transaction((eu) => {
  exigir(eu);
  const t = agora(), f = abrir(eu, t);
  guardar(f);
  return minhaVisao(f, t);
});

export const agir = db.transaction((acao, corpo, eu) => {
  exigir(eu);
  if (!Object.hasOwn(ACOES, acao)) throw new Recusa('rota desconhecida', 404);
  const t = agora();
  q.limpar.run(R.diaDe(t) - 2);
  const f = abrir(eu, t);
  const extra = ACOES[acao](f, corpo && typeof corpo === 'object' ? corpo : {}, t) || {};
  f.ativa_em = t;
  guardar(f);
  // a colheita que acabou de bater a meta já recebe o prêmio
  return { ...extra, fazenda: minhaVisao(f, t), vila: vila(t) };
});
