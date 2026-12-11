// Coordena a mineração: busca o desafio de cada minuto, distribui para os trabalhadores,
// junta as shares achadas e manda para o servidor. Igual no navegador e no programa.
//
//   const m = criarCliente({ api, conta, trabalhadores: n, duty, criarTrabalhador, aoAtualizar });
//   m.iniciar(); m.intensidade(n, duty); m.pausar(true|false); m.parar();

const ENVIO_MS = 15_000;
const ALVO_SHARE_S = 4; // dificuldade ajustada para ~1 share a cada 4 s por máquina
// o servidor não aceita mais que isso por endereço num minuto (servidor/src/minerio.js): guardar e mandar
// mais só gastaria pedidos, mesmo que um `t` muito baixo faça achar milhares de shares por segundo
const MAX_SHARES_MINUTO = 5000;

// Dificuldade (bits zero) que o servidor pode mandar: de DIFIC_MIN (16 no servidor, 8 nos testes do
// projeto) até T_MAXIMO = 48 (comum/trabalho.js); 64 é o máximo que o hasher confere. Abaixo de 8, quase
// todo hash vira share e o minerador mandaria centenas de pedidos por segundo.
const dificuldadeValida = (t) => Number.isInteger(t) && t >= 8 && t <= 64;
// Resposta do /api/estado no formato esperado: minuto inteiro, dificuldades válidas e desafio de 64
// dígitos hex (ou nenhum, antes do lançamento). Qualquer outra coisa (servidor com defeito, algo no meio
// do caminho) conta como falha de conexão, em vez de derrubar o minerador ou matar os trabalhadores.
const estadoValido = (e) => Number.isInteger(e?.minuto) && dificuldadeValida(e.dificMin) && (e.t == null || dificuldadeValida(e.t))
  && (e.desafio == null || /^(0x)?[0-9a-fA-F]{64}$/.test(e.desafio));
// Espera até o próximo pedido de estado. O servidor diz quantos segundos faltam no minuto; um valor
// negativo, enorme ou que não é número viraria centenas de pedidos por segundo.
const esperaMs = (s) => (Number.isFinite(s) ? Math.min(60, Math.max(1, s)) : 5) * 1000 + 300;
// aviso de falha num pedido; o código do redirecionamento é só um número (nada do texto do servidor)
const semConexao = (e) => (e?.redirecionamento ? `o servidor mandou um redirecionamento (HTTP ${e.redirecionamento}), que não é seguido` : 'sem conexão com o servidor');

// aoGuardar(minuto, t, nonces) / aoEnviado(minuto, nonces): opcionais, para o site guardar uma cópia
// das shares ainda não entregues e mandá-las na hora de trocar de página (js/motor.js)
export function criarCliente({ api, conta, trabalhadores = 1, duty = 0.5, criarTrabalhador, aoAtualizar = () => {}, aoLog = () => {}, aoGuardar = null, aoEnviado = null }) {
  conta = conta.toLowerCase();
  const est = {
    conta,
    minuto: null,
    t: null,
    dificMin: 16,
    hashrate: 0, // hashes/s medidos
    aceitos: 0,
    recusados: 0,
    sharesMinuto: 0,
    segundosRestantes: 60,
    blocos: 0,
    proximaRecompensa: '0',
    mineradoresAgora: 0,
    rodando: false,
    pausado: false,
    erro: null,
  };
  let ws = [];
  let desafioAtual = null;
  const pendentes = new Map(); // minuto -> [nonces]
  const tDoMinuto = new Map(); // minuto -> dificuldade usada nele
  const guardadas = new Map(); // minuto -> shares já guardadas para envio (até MAX_SHARES_MINUTO)
  let timerMinuto = null, timerEnvio = null, timerTaxa = null;
  let feitosJanela = 0, inicioJanela = Date.now();

  function avisar() { aoAtualizar({ ...est }); }

  function aoMensagem(msg) {
    if (msg.tipo !== 'lote') return;
    feitosJanela += msg.feitos;
    const n = guardadas.get(msg.minuto) || 0;
    const achados = msg.achados.slice(0, MAX_SHARES_MINUTO - n);
    if (achados.length && tDoMinuto.has(msg.minuto)) {
      guardadas.set(msg.minuto, n + achados.length);
      let l = pendentes.get(msg.minuto);
      if (!l) pendentes.set(msg.minuto, (l = []));
      l.push(...achados);
      if (aoGuardar) aoGuardar(msg.minuto, tDoMinuto.get(msg.minuto), achados);
    }
  }

  function montarTrabalhadores(n) {
    while (ws.length > n) ws.pop().enviar({ tipo: 'parar' });
    while (ws.length < n) {
      const w = criarTrabalhador(aoMensagem);
      w.enviar({ tipo: 'intensidade', duty });
      if (desafioAtual) w.enviar(desafioAtual);
      if (est.pausado) w.enviar({ tipo: 'pausar', pausado: true });
      ws.push(w);
    }
  }

  // `t` que o servidor travou para este endereço (outra máquina minerando para o mesmo endereço
  // chegou antes): usado também nos minutos seguintes, para as máquinas não ficarem trocando
  let tCombinado = null, tCombinadoAte = 0;

  function escolherT() {
    if (tCombinado !== null && Date.now() < tCombinadoAte) return Math.max(est.dificMin, tCombinado);
    if (!est.hashrate) return est.dificMin;
    const t = Math.floor(Math.log2(est.hashrate * ALVO_SHARE_S));
    return Math.min(40, Math.max(est.dificMin, t));
  }

  async function pedir(caminho, corpo) {
    // redirect: 'manual': um redirecionamento não é seguido (vira erro logo abaixo), então o endereço e
    // as shares só vão para o servidor escolhido. Prazo de 20 s só para os GET: uma resposta que para no
    // meio deixava o minerador ~5 min sem desafio. O envio de shares não tem prazo: cortar um envio lento
    // que o servidor já aceitou faria mandar as mesmas shares de novo (contadas como repetidas).
    const r = await fetch(api + caminho, { redirect: 'manual', ...(corpo ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) } : { signal: AbortSignal.timeout?.(20_000) }) });
    // o Node devolve o 3xx; o navegador devolve status 0 com type 'opaqueredirect'
    if (r.type === 'opaqueredirect' || (r.status >= 300 && r.status < 400)) { const e = new Error('redirecionamento'); e.redirecionamento = r.status || '3xx'; throw e; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.erro || `HTTP ${r.status}`); e.dados = j; throw e; }
    return j;
  }

  async function enviarPendentes(minuto) {
    const l = pendentes.get(minuto);
    if (!l || !l.length) return;
    pendentes.delete(minuto);
    for (let i = 0; i < l.length; i += 64) {
      const lote = l.slice(i, i + 64);
      try {
        const r = await pedir('/api/shares', { conta, minuto, t: tDoMinuto.get(minuto), nonces: lote });
        // só números inteiros entram na contagem (ela vai para a tela)
        const aceitos = Number.isInteger(r.aceitos) ? r.aceitos : 0;
        if (aoEnviado) aoEnviado(minuto, lote);
        est.aceitos += aceitos; est.recusados += Number.isInteger(r.recusados) ? r.recusados : 0;
        // outra máquina deste endereço travou outro `t` neste minuto: passa a usar o mesmo, senão
        // as shares abaixo dele não contam (servidor de 05/12/2026 em diante)
        if (dificuldadeValida(r.tTravado) && r.tTravado !== tDoMinuto.get(minuto)) {
          tDoMinuto.set(minuto, r.tTravado);
          tCombinado = r.tTravado; tCombinadoAte = Date.now() + 10 * 60_000;
          if (minuto === est.minuto && desafioAtual) {
            est.t = r.tTravado;
            desafioAtual = { ...desafioAtual, t: r.tTravado };
            for (const w of ws) w.enviar(desafioAtual);
          }
        }
        if (minuto === est.minuto) { est.sharesMinuto += aceitos; est.mineradoresAgora = r.mineradores; }
        est.erro = null;
      } catch (e) {
        if (/minuto encerrado/.test(e.message)) { aoLog(`shares do minuto ${minuto} chegaram tarde`); est.recusados += lote.length; if (aoEnviado) aoEnviado(minuto, lote); }
        else { est.erro = semConexao(e); const v = pendentes.get(minuto) || []; pendentes.set(minuto, v.concat(lote)); }
      }
    }
    avisar();
  }

  async function novoMinuto() {
    clearTimeout(timerMinuto);
    if (!est.rodando) return;
    let e;
    try {
      e = await pedir(`/api/estado?conta=${conta}`);
      if (!estadoValido(e)) throw new Error('resposta inválida');
      est.erro = null;
    } catch (x) {
      est.erro = semConexao(x);
      avisar();
      timerMinuto = setTimeout(novoMinuto, 5000);
      return;
    }
    est.dificMin = e.dificMin;
    est.segundosRestantes = e.segundosRestantes;
    est.blocos = e.blocos;
    est.proximaRecompensa = e.proximaRecompensa;
    est.mineradoresAgora = e.mineradoresAgora;
    if (e.minuto < 0 || !e.desafio) {
      est.erro = 'a mineração ainda não começou';
      avisar();
      timerMinuto = setTimeout(novoMinuto, esperaMs(e.segundosRestantes));
      return;
    }
    if (e.minuto !== est.minuto) {
      const anterior = est.minuto;
      est.minuto = e.minuto;
      // desde a fase 4 o servidor diz a dificuldade deste endereço no minuto; servidor antigo: escolhe aqui
      est.t = Number.isInteger(e.t) ? e.t : escolherT();
      est.sharesMinuto = 0;
      tDoMinuto.set(e.minuto, est.t);
      for (const m of tDoMinuto.keys()) if (m < e.minuto - 2) { tDoMinuto.delete(m); guardadas.delete(m); }
      desafioAtual = { tipo: 'desafio', minuto: e.minuto, desafio: e.desafio, conta, t: est.t };
      for (const w of ws) w.enviar(desafioAtual);
      if (anterior !== null) enviarPendentes(anterior); // ainda dentro do tempo de graça
    }
    avisar();
    timerMinuto = setTimeout(novoMinuto, esperaMs(e.segundosRestantes));
  }

  return {
    estado: () => ({ ...est }),
    iniciar() {
      if (est.rodando) return;
      est.rodando = true;
      montarTrabalhadores(trabalhadores);
      novoMinuto();
      timerEnvio = setInterval(() => { if (est.minuto !== null) enviarPendentes(est.minuto); }, ENVIO_MS);
      timerTaxa = setInterval(() => {
        const s = (Date.now() - inicioJanela) / 1000;
        if (s >= 5) {
          const medido = feitosJanela / s;
          est.hashrate = est.hashrate ? est.hashrate * 0.6 + medido * 0.4 : medido;
          feitosJanela = 0; inicioJanela = Date.now();
          est.segundosRestantes = Math.max(0, est.segundosRestantes - 5);
          avisar();
        }
      }, 5000);
      avisar();
    },
    intensidade(n, novoDuty) {
      trabalhadores = n; duty = novoDuty;
      if (!est.rodando) return;
      montarTrabalhadores(n);
      for (const w of ws) w.enviar({ tipo: 'intensidade', duty });
    },
    pausar(p) {
      est.pausado = Boolean(p);
      for (const w of ws) w.enviar({ tipo: 'pausar', pausado: est.pausado });
      if (est.pausado) est.hashrate = 0;
      avisar();
    },
    async parar() {
      est.rodando = false;
      clearTimeout(timerMinuto); clearInterval(timerEnvio); clearInterval(timerTaxa);
      if (est.minuto !== null) await enviarPendentes(est.minuto);
      montarTrabalhadores(0);
      avisar();
    },
  };
}
