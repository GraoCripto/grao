// Barrinha de mineração nas páginas do site (menos a Minerar): quem ligou a mineração continua
// minerando enquanto passeia pelo site. Carregada pelo base.js só quando a mineração está ligada.
import { link, t, taxa } from './util.js';
import { modos, criarMotor, lerMineracao, salvarMineracao, CHAVE_MINERANDO, prefereGpu, continuarEscondida, temPlaca, pegarTrava } from './motor.js';

const inicial = lerMineracao();
if (inicial) montar(inicial);

function montar(lig) {
  const conta = lig.conta;
  let modo = lig.modo;
  let motor = null, trava = null, gpu = false, fechada = false, remoto = false;

  const pulso = document.createElement('i');
  pulso.className = 'gm-pulso';
  pulso.setAttribute('aria-hidden', 'true');
  const texto = document.createElement('span');
  texto.className = 'gm-texto';
  texto.textContent = t('Minerando…', 'Mining…');
  const ir = document.createElement('a');
  ir.className = 'gm-ir';
  ir.href = link('/minerar');
  ir.title = t('Abrir a página Minerar', 'Open the Mine page');
  ir.append('⛏ ', pulso, texto);
  const botao = document.createElement('button');
  botao.type = 'button';
  botao.className = 'gm-parar';
  botao.textContent = t('Parar', 'Stop');
  const barra = document.createElement('div');
  barra.className = 'gm-barra';
  barra.id = 'gm-barra';
  barra.setAttribute('role', 'status');
  barra.append(ir, botao);
  document.body.append(barra);

  function mostrar(e) {
    barra.classList.toggle('gm-parada', Boolean(e.pausado || e.erro));
    texto.textContent = e.erro ? t('Minerando · sem conexão', 'Mining · offline')
      : e.pausado ? t('Mineração pausada (aba escondida)', 'Mining paused (tab hidden)')
        : e.hashrate ? t('Minerando · ', 'Mining · ') + taxa(e.hashrate) + (gpu ? t(' (placa de vídeo)', ' (graphics card)') : '')
          : t('Minerando…', 'Mining…');
  }

  function ligarMotor() {
    const m = modos(gpu)[modo];
    motor = criarMotor({
      api: window.GRAO_API || location.origin, conta, n: m.n, duty: m.duty, gpu,
      aoEstado: mostrar,
      aoGpuFalhou: async () => { if (!gpu || !motor) return; gpu = false; const c = motor; motor = null; await c.parar(); if (!fechada) ligarMotor(); },
    });
    motor.iniciar();
    if (document.hidden && !continuarEscondida()) motor.pausar(true);
  }

  async function comecar() {
    const [tr, placa] = await Promise.all([pegarTrava(), prefereGpu() ? temPlaca() : false]);
    if (fechada || !lerMineracao()) { if (tr) tr.soltar(); fechar(); return; }
    gpu = placa;
    if (!tr) { remoto = true; texto.textContent = t('Minerando em outra aba', 'Mining in another tab'); esperarTrava(); return; }
    trava = tr;
    ligarMotor();
  }

  // outra aba está minerando: quando ela fechar ou sair do site, esta assume (só se estiver à vista)
  function esperarTrava() {
    const id = setInterval(async () => {
      if (fechada || !remoto) { clearInterval(id); return; }
      if (document.hidden) return;
      const tr = await pegarTrava();
      if (!tr) return;
      clearInterval(id);
      if (fechada) { tr.soltar(); return; }
      remoto = false; trava = tr;
      ligarMotor();
    }, 3000);
  }

  async function fechar() {
    if (fechada) return;
    fechada = true;
    barra.remove();
    const c = motor; motor = null;
    if (c) await c.parar(); // manda as shares que faltam
    if (trava) { trava.soltar(); trava = null; }
  }

  botao.onclick = () => { salvarMineracao(null); fechar(); };

  // parou ou mudou o ritmo em outra aba (página Minerar ou outra barrinha)
  addEventListener('storage', (ev) => {
    if (fechada || (ev.key !== CHAVE_MINERANDO && ev.key !== null)) return;
    const s = lerMineracao();
    if (!s || s.conta !== conta) { fechar().then(() => { if (s) montar(s); }); return; }
    if (s.modo !== modo) { modo = s.modo; if (motor) { const m = modos(gpu)[modo]; motor.intensidade(m.n, m.duty); } }
  });
  document.addEventListener('visibilitychange', () => { if (motor) motor.pausar(document.hidden && !continuarEscondida()); });

  comecar();
}
