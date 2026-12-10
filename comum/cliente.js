// Coordena a mineração: busca o desafio de cada minuto, distribui para os trabalhadores,
// junta as shares achadas e manda para o servidor. Igual no navegador e no programa.
//
//   const m = criarCliente({ api, conta, trabalhadores: n, duty, criarTrabalhador, aoAtualizar });
//   m.iniciar(); m.intensidade(n, duty); m.pausar(true|false); m.parar();

const ENVIO_MS = 15_000;
const ALVO_SHARE_S = 4;
// o servidor só aceita 5000 shares por endereço por minuto (MAX_SHARES_MINUTO): o resto nem é
// enviado. Acontece nos primeiros minutos de uma máquina muito rápida (placa de vídeo), até o
// servidor subir a dificuldade pelo histórico.
const MAX_SHARES_MINUTO = 5000; // dificuldade ajustada para ~1 share a cada 4 s por máquina

export function criarCliente({ api, conta, trabalhadores = 1, duty = 0.5, criarTrabalhador, aoAtualizar = () => {}, aoLog = () => {} }) {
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
  const guardadas = new Map(); // minuto -> quantas shares já entraram em pendentes
  const tDoMinuto = new Map(); // minuto -> dificuldade usada nele
  let timerMinuto = null, timerEnvio = null, timerTaxa = null;
  let feitosJanela = 0, inicioJanela = Date.now();

  function avisar() { aoAtualizar({ ...est }); }

  function aoMensagem(msg) {
    if (msg.tipo !== 'lote') return;
    feitosJanela += msg.feitos;
    if (msg.achados.length && tDoMinuto.has(msg.minuto)) {
      const ja = guardadas.get(msg.minuto) || 0;
      const cabe = Math.max(0, MAX_SHARES_MINUTO - ja);
      if (!cabe) return;
      const novos = msg.achados.length > cabe ? msg.achados.slice(0, cabe) : msg.achados;
      guardadas.set(msg.minuto, ja + novos.length);
      let l = pendentes.get(msg.minuto);
      if (!l) pendentes.set(msg.minuto, (l = []));
      l.push(...novos);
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
    const r = await fetch(api + caminho, corpo ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) } : {});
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
        est.aceitos += r.aceitos; est.recusados += r.recusados;
        // outra máquina deste endereço travou outro `t` neste minuto: passa a usar o mesmo, senão
        // as shares abaixo dele não contam (servidor de 05/12/2026 em diante)
        if (Number.isInteger(r.tTravado) && r.tTravado !== tDoMinuto.get(minuto)) {
          tDoMinuto.set(minuto, r.tTravado);
          tCombinado = r.tTravado; tCombinadoAte = Date.now() + 10 * 60_000;
          if (minuto === est.minuto && desafioAtual) {
            est.t = r.tTravado;
            desafioAtual = { ...desafioAtual, t: r.tTravado };
            for (const w of ws) w.enviar(desafioAtual);
          }
        }
        if (minuto === est.minuto) { est.sharesMinuto += r.aceitos; est.mineradoresAgora = r.mineradores; }
        est.erro = null;
      } catch (e) {
        if (/minuto encerrado/.test(e.message)) { aoLog(`shares do minuto ${minuto} chegaram tarde`); est.recusados += lote.length; }
        else { est.erro = 'sem conexão com o servidor'; const v = pendentes.get(minuto) || []; pendentes.set(minuto, v.concat(lote)); }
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
      est.erro = null;
    } catch {
      est.erro = 'sem conexão com o servidor';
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
      timerMinuto = setTimeout(novoMinuto, Math.min(60, e.segundosRestantes) * 1000 + 300);
      return;
    }
    if (e.minuto !== est.minuto) {
      const anterior = est.minuto;
      est.minuto = e.minuto;
      // desde a fase 4 o servidor diz a dificuldade deste endereço no minuto; servidor antigo: escolhe aqui
      est.t = Number.isInteger(e.t) ? e.t : escolherT();
      est.sharesMinuto = 0;
      tDoMinuto.set(e.minuto, est.t);
      for (const m of tDoMinuto.keys()) if (m < e.minuto - 2) tDoMinuto.delete(m);
      for (const m of guardadas.keys()) if (m < e.minuto - 2) guardadas.delete(m);
      desafioAtual = { tipo: 'desafio', minuto: e.minuto, desafio: e.desafio, conta, t: est.t };
      for (const w of ws) w.enviar(desafioAtual);
      if (anterior !== null) enviarPendentes(anterior); // ainda dentro do tempo de graça
    }
    avisar();
    timerMinuto = setTimeout(novoMinuto, e.segundosRestantes * 1000 + 300);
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
