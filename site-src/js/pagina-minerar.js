import { criarCliente } from '../../comum/cliente.js';
import { $, pedir, estado, ehEndereco, formatarGrao, taxa, el, inteiro, hora, curto, t, LOCALE, link, erroTxt } from './util.js';
import { criarIdentidade, contaSalva, salvarConta, ehIdentidadeLocal } from './identidade.js';

const ehCelular = (navigator.userAgentData && navigator.userAgentData.mobile) || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const nucleos = Math.max(1, navigator.hardwareConcurrency || 2);
let carregando = false;

const MODOS = {
  leve: () => ({ n: 1, duty: ehCelular && !carregando ? 0.3 : 0.5, desc: ehCelular ? t('Um pedaço de um núcleo, para não esquentar o celular.', 'Part of one core, so the phone does not heat up.') : t('Meio núcleo. Você quase não percebe.', 'Half a core. You will barely notice it.') }),
  medio: () => ({ n: Math.max(1, Math.floor(nucleos / 2)), duty: 0.8, desc: t(`${Math.max(1, Math.floor(nucleos / 2))} de ${nucleos} núcleos. O ventilador pode ligar.`, `${Math.max(1, Math.floor(nucleos / 2))} of ${nucleos} cores. The fan may turn on.`) }),
  maximo: () => ({ n: Math.max(1, nucleos - 1), duty: 1, desc: t(`${Math.max(1, nucleos - 1)} de ${nucleos} núcleos, força total. Esquenta e gasta mais energia.`, `${Math.max(1, nucleos - 1)} of ${nucleos} cores, full power. Runs hot and uses more energy.`) }),
};
// placa de vídeo (WebGPU): um trabalhador só, a intensidade vira o tempo de descanso
const MODOS_GPU = {
  leve: () => ({ n: 1, duty: 0.25, desc: t('Placa de vídeo com folga: ela trabalha 1 parte e descansa 3.', 'Graphics card with room to spare: it works 1 part and rests 3.') }),
  medio: () => ({ n: 1, duty: 0.6, desc: t('Placa de vídeo em ritmo médio. O ventilador pode ligar.', 'Graphics card at a medium pace. The fan may turn on.') }),
  maximo: () => ({ n: 1, duty: 1, desc: t('Placa de vídeo em força total. Esquenta e gasta mais energia.', 'Graphics card at full power. Runs hot and uses more energy.') }),
};
let gpuDisponivel = false;
let usarGpu = false;
const modoAtual = () => (usarGpu ? MODOS_GPU : MODOS)[modo]();
const lerPref = () => { try { return localStorage.getItem('grao-gpu'); } catch { return null; } };
const salvarPref = (v) => { try { localStorage.setItem('grao-gpu', v ? '1' : '0'); } catch {} };

let modo = 'leve';
let conta = null;
let cliente = null;

function mostrarModo() {
  for (const b of document.querySelectorAll('[data-modo]')) b.setAttribute('aria-pressed', String(b.dataset.modo === modo));
  $('m-modo-desc').textContent = modoAtual().desc;
}

function definirConta(c, local) {
  conta = c.toLowerCase();
  salvarConta(conta);
  $('m-sem-conta').classList.add('oculto');
  $('m-com-conta').classList.remove('oculto');
  $('m-conta').textContent = curto(conta);
  $('m-conta').title = conta;
  const cor = (i) => `hsl(${parseInt(conta.slice(2 + i * 6, 8 + i * 6), 16) % 360} 65% 55%)`;
  $('m-avatar').style.background = `conic-gradient(from 45deg, ${cor(0)}, ${cor(1)}, ${cor(2)}, ${cor(0)})`;
  $('m-selo-conta').textContent = local ? t('Carteira deste navegador', 'This browser\'s wallet') : t('Sua carteira', 'Your wallet');
  $('m-selo-conta').classList.toggle('temporaria', local);
  $('m-tipo-conta').classList.toggle('alerta', local);
  $('m-tipo-conta').replaceChildren(...(local
    ? [el('strong', {}, t('Não é a sua MetaMask. ', 'This is not your MetaMask. ')), t('Ela só existe neste navegador: se você limpar os dados, ela some. Para sacar, ligue-a à sua carteira em ', 'It only exists in this browser: if you clear your data, it is gone. To withdraw, link it to your wallet on '), el('a', { href: link('/carteira') }, t('Minha carteira', 'My wallet')), t(' ou troque pelo endereço da sua MetaMask.', ' or switch to your MetaMask address.')]
    : [t('O GRAO minerado vai direto para este endereço.', 'The GRAO you mine goes straight to this address.')]));
  $('m-iniciar').disabled = false;
  atualizarSaldo();
}

$('m-usar').onclick = () => {
  const v = $('m-endereco').value.trim();
  if (!ehEndereco(v)) { $('m-endereco-erro').classList.remove('oculto'); return; }
  $('m-endereco-erro').classList.add('oculto');
  definirConta(v, false);
};
$('m-copiar').onclick = async () => {
  try { await navigator.clipboard.writeText(conta); $('m-copiar').textContent = '✓'; setTimeout(() => { $('m-copiar').textContent = '⧉'; }, 1500); } catch {}
};
$('m-endereco').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') $('m-usar').click(); });
$('m-sem-carteira').onclick = () => definirConta(criarIdentidade().address, true);
$('m-trocar').onclick = async () => {
  if (cliente) await parar();
  conta = null;
  $('m-sem-conta').classList.remove('oculto');
  $('m-com-conta').classList.add('oculto');
  $('m-iniciar').disabled = true;
};
for (const b of document.querySelectorAll('[data-modo]')) {
  b.onclick = () => {
    modo = b.dataset.modo;
    mostrarModo();
    if (cliente) { const m = modoAtual(); cliente.intensidade(m.n, m.duty); }
  };
}

function mostrar(e) {
  $('m-taxa').textContent = e.pausado ? t('pausado', 'paused') : taxa(e.hashrate);
  $('m-shares').textContent = inteiro(e.sharesMinuto);
  const espera = e.rodando && e.erro && e.segundosRestantes > 60; // antes do lançamento
  $('m-tempo').textContent = !e.rodando ? '—' : espera ? (e.segundosRestantes > 86400 ? t('em breve', 'soon') : `${Math.ceil(e.segundosRestantes / 60)}min`) : `${e.segundosRestantes}s`;
  const resto = e.rodando && !espera ? Math.min(60, Math.max(0, e.segundosRestantes)) / 60 : 1;
  $('m-anel').style.strokeDashoffset = String(326.73 * resto);
  $('m-pulso').classList.toggle('ativo', e.rodando && !e.pausado);
  $('m-status').textContent = !e.rodando ? t('Parado', 'Stopped') : e.pausado ? t('Pausado (página escondida)', 'Paused (page hidden)') : t(`Minerando · ${inteiro(e.mineradoresAgora)} minerando agora`, `Mining · ${inteiro(e.mineradoresAgora)} mining now`);
  $('m-erro').classList.toggle('oculto', !e.erro);
  $('m-erro').textContent = e.erro ? erroTxt(e.erro) : '';
}

let ultimoMinuto = null;
function aoAtualizar(e) {
  mostrar(e);
  if (e.minuto !== ultimoMinuto) { ultimoMinuto = e.minuto; setTimeout(atualizarSaldo, 12000); }
}

// Coordenação na própria página (navegador sem worker dentro de worker): como era antes.
function clienteNaPagina({ api, n, duty, gpu }) {
  return criarCliente({
    api, conta, trabalhadores: n, duty,
    criarTrabalhador(aoMensagem) {
      const w = new Worker(gpu ? '/js/trabalhador-gpu.js' : '/js/trabalhador.js');
      w.onmessage = (ev) => (ev.data.tipo === 'gpu-falhou' ? gpuFalhou(ev.data.erro) : aoMensagem(ev.data));
      return { enviar: (msg) => w.postMessage(msg), encerrar: () => w.terminate() };
    },
    aoAtualizar,
  });
}

// Coordenação num worker (js/coordenador.js): continua no ritmo certo com a aba escondida ou minimizada.
// Mesmo jeito de usar que o criarCliente.
function clienteNoWorker(op) {
  let w;
  try { w = new Worker('/js/coordenador.js'); } catch { return clienteNaPagina(op); }
  let ultimo = { rodando: false, pausado: false, hashrate: 0, sharesMinuto: 0, segundosRestantes: 60, mineradoresAgora: 0, erro: null };
  let reserva = null; // cliente na página, se o worker não puder criar trabalhadores
  let pausado = false;
  let aoParar = null;
  const proxy = {
    iniciar() { w.postMessage({ tipo: 'iniciar', ...op, conta }); },
    intensidade(n, duty) { op = { ...op, n, duty }; if (reserva) reserva.intensidade(n, duty); else w.postMessage({ tipo: 'intensidade', n, duty }); },
    pausar(p) { pausado = Boolean(p); if (reserva) reserva.pausar(p); else w.postMessage({ tipo: 'pausar', pausado }); },
    estado: () => (reserva ? reserva.estado() : { ...ultimo }),
    parar() {
      if (reserva) { w.terminate(); return reserva.parar(); }
      return new Promise((fim) => {
        const acabar = () => { w.terminate(); fim(); };
        aoParar = acabar;
        setTimeout(acabar, 10000); // não espera para sempre pelas últimas shares
        w.postMessage({ tipo: 'parar' });
      });
    },
  };
  w.onmessage = (ev) => {
    const m = ev.data;
    if (m.tipo === 'estado') { ultimo = m.e; aoAtualizar(m.e); }
    else if (m.tipo === 'gpu-falhou') gpuFalhou(m.erro);
    else if (m.tipo === 'parado') { if (m.e) ultimo = m.e; if (aoParar) aoParar(); }
    else if (m.tipo === 'sem-aninhado') { w.terminate(); reserva = clienteNaPagina(op); reserva.iniciar(); if (pausado) reserva.pausar(true); }
  };
  w.onerror = () => { if (!reserva) { reserva = clienteNaPagina(op); reserva.iniciar(); } };
  return proxy;
}

async function iniciar() {
  const m = modoAtual();
  cliente = clienteNoWorker({ api: window.GRAO_API || location.origin, n: m.n, duty: m.duty, gpu: usarGpu });
  cliente.iniciar();
  if (document.hidden && !continuarEscondida()) cliente.pausar(true);
  $('m-iniciar').textContent = t('■ Parar', '■ Stop');
  $('m-iniciar').classList.add('ligado');
}
async function parar() {
  const c = cliente; cliente = null;
  $('m-iniciar').textContent = t('⛏ Minerar', '⛏ Mine');
  $('m-iniciar').classList.remove('ligado');
  if (c) { await c.parar(); mostrar(c.estado()); }
  atualizarSaldo();
}
$('m-iniciar').onclick = () => (cliente ? parar() : iniciar());

// a placa não abriu ou calculou errado: volta para o processador sem parar a mineração
async function gpuFalhou(erro) {
  if (!usarGpu) return;
  usarGpu = false; gpuDisponivel = false;
  $('m-gpu').checked = false;
  $('m-gpu-caixa').classList.add('oculto');
  const aviso = $('m-gpu-aviso');
  aviso.textContent = t('A placa de vídeo não funcionou neste navegador, então a mineração continua no processador.', 'The graphics card did not work in this browser, so mining continues on the processor.') + (erro ? ` (${erro})` : '');
  aviso.classList.remove('oculto');
  mostrarModo();
  if (cliente) { await parar(); iniciar(); }
}
async function trocarGpu(v) {
  usarGpu = v && gpuDisponivel;
  salvarPref(usarGpu);
  mostrarModo();
  if (cliente) { await parar(); iniciar(); }
}
$('m-gpu').onchange = () => trocarGpu($('m-gpu').checked);

// a opção só aparece se o navegador tiver WebGPU e uma placa; no computador já vem ligada
(async () => {
  try {
    const semPlaca = () => {
      if (ehCelular) return;
      const aviso = $('m-gpu-aviso');
      aviso.textContent = t('Este navegador não liberou a placa de vídeo, então a mineração usa só o processador. No Chrome, veja se "Usar aceleração de gráficos quando disponível" está ligado (Configurações → Sistema) e se o driver da placa está atualizado.', 'This browser did not allow the graphics card, so mining uses only the processor. In Chrome, check that "Use graphics acceleration when available" is on (Settings → System) and that the graphics driver is up to date.');
      aviso.classList.remove('oculto');
    };
    if (!navigator.gpu) return semPlaca();
    const ad = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!ad || (ad.info && ad.info.isFallbackAdapter) || ad.isFallbackAdapter) return semPlaca();
    gpuDisponivel = true;
    const pref = lerPref();
    usarGpu = pref === null ? !ehCelular : pref === '1';
    $('m-gpu').checked = usarGpu;
    $('m-gpu-caixa').classList.remove('oculto');
    mostrarModo();
    if (cliente && usarGpu) { await parar(); iniciar(); } // começou a minerar antes da placa ser achada
  } catch {}
})();

// aba escondida ou janela minimizada: pausa, a não ser que a pessoa tenha pedido para continuar
// (no celular a opção vem desligada: o sistema congela a página de qualquer jeito)
const lerFundo = () => { try { return localStorage.getItem('grao-fundo'); } catch { return null; } };
const salvarFundo = (v) => { try { localStorage.setItem('grao-fundo', v ? '1' : '0'); } catch {} };
{
  const pref = lerFundo();
  $('m-fundo').checked = pref === null ? !ehCelular : pref === '1';
}
function continuarEscondida() { return $('m-fundo').checked; }
$('m-fundo').onchange = () => {
  salvarFundo(continuarEscondida());
  if (cliente) cliente.pausar(document.hidden && !continuarEscondida());
};
document.addEventListener('visibilitychange', () => { if (cliente) cliente.pausar(document.hidden && !continuarEscondida()); });

let limiteBlocos = 30;
const pct = (v) => v.toLocaleString(LOCALE, { maximumFractionDigits: v < 10 ? 1 : 0 }) + '%';
function hashesTexto(h) {
  if (h >= 1e9) return (h / 1e9).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + t(' bi', ' billion');
  if (h >= 1e6) return (h / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 1 }) + t(' mi', ' million');
  return Math.round(h / 1e3).toLocaleString(LOCALE) + t(' mil', ' thousand');
}

async function atualizarSaldo() {
  if (!conta) return;
  try {
    const [c, e] = await Promise.all([pedir(`/api/conta/${conta}?limite=${limiteBlocos}`), estado()]);
    $('m-minerado').textContent = formatarGrao(c.minerado, 4);

    // resumo
    const r = c.resumo;
    $('m-hora-ganho').textContent = '+' + formatarGrao(r.hora.ganho, 2);
    $('m-hora-info').textContent = t(`${inteiro(r.hora.blocos)} bloco(s) · ${hashesTexto(r.hora.hashes)} de hashes`, `${inteiro(r.hora.blocos)} block(s) · ${hashesTexto(r.hora.hashes)} hashes`);
    $('m-dia-ganho').textContent = '+' + formatarGrao(r.dia.ganho, 2);
    $('m-dia-info').textContent = t(`${inteiro(r.dia.blocos)} bloco(s) · ${hashesTexto(r.dia.hashes)} de hashes`, `${inteiro(r.dia.blocos)} block(s) · ${hashesTexto(r.dia.hashes)} hashes`);
    $('m-media').textContent = r.dia.blocos ? formatarGrao(BigInt(r.dia.ganho) / BigInt(r.dia.blocos), 2) : '—';
    $('m-media-info').textContent = t('GRAO por bloco em que você minerou', 'GRAO per block you mined in');
    $('m-sacavel').textContent = formatarGrao(c.noDestinoPublicado, 2);
    $('m-sacavel-info').textContent = (c.destino !== conta ? t('na carteira ligada', 'in the linked wallet') : t('nesta carteira', 'in this wallet')) + t(' · saque em Minha carteira', ' · withdraw on My wallet');

    // tabela
    const tb = $('m-ultimos');
    if (c.ultimos.length) {
      tb.replaceChildren(...c.ultimos.map((u) => {
        const registrado = u.bloco <= c.sacavelAteBloco;
        return el('tr', {},
          el('td', {}, '#' + inteiro(u.bloco)),
          el('td', { class: 'so-largo' }, hora(e.inicio + (u.minuto + 1) * 60)),
          el('td', { class: 'dir so-largo' }, formatarGrao(u.recompensa, 2)),
          el('td', { class: 'dir so-largo' }, hashesTexto(u.peso * 2 ** c.dificMin)),
          el('td', { class: 'dir' }, pct((100 * u.peso) / u.peso_total)),
          el('td', { class: 'dir so-largo' }, inteiro(u.mineradores)),
          el('td', { class: 'dir' }, '+' + formatarGrao(u.ganho, 4)),
          el('td', {}, el('span', { class: 'selo-situacao' + (registrado ? ' ok' : ''), title: registrado ? t('Já está no contrato: dá para sacar em Minha carteira', 'Already in the contract: you can withdraw on My wallet') : t('Entra no próximo registro no contrato', 'Goes into the next registration in the contract') }, registrado ? t('no contrato', 'in contract') : t('aguardando', 'waiting'))),
        );
      }));
    }
    $('m-mais-caixa').classList.toggle('oculto', c.ultimos.length < limiteBlocos || limiteBlocos >= 200);
  } catch {}
}
$('m-mais').onclick = () => { limiteBlocos = Math.min(200, limiteBlocos + 50); atualizarSaldo(); };
setInterval(() => { if (cliente) atualizarSaldo(); }, 30000);

// celular: avisa e, no Android, aproveita quando está carregando
if (ehCelular) {
  const p = $('m-celular');
  p.classList.remove('oculto');
  p.textContent = t('No celular, a mineração só acontece com esta página aberta na tela.', 'On a phone, mining only happens while this page is open on the screen.');
  if (navigator.getBattery) navigator.getBattery().then((b) => {
    const att = () => { carregando = b.charging; p.textContent = t('No celular, a mineração só acontece com esta página aberta na tela.', 'On a phone, mining only happens while this page is open on the screen.') + (b.charging ? t(' Carregando: o modo leve usa um pouco mais.', ' Charging: light mode uses a little more.') : ''); if (cliente && modo === 'leve') cliente.intensidade(1, MODOS.leve().duty); };
    b.addEventListener('chargingchange', att); att();
  }).catch(() => {});
}

mostrarModo();
const salva = contaSalva();
if (salva && ehEndereco(salva)) definirConta(salva, ehIdentidadeLocal(salva));

// números ao vivo no topo
async function atualizarTopo() {
  try {
    const e = await estado(true);
    $('m-h-bloco').textContent = e.minuto < 0 ? t('em breve', 'soon') : '#' + inteiro(e.blocos + 1);
    $('m-h-mineradores').textContent = inteiro(e.mineradoresAgora);
    $('m-h-recompensa').textContent = formatarGrao(e.proximaRecompensa, 0) + ' GRAO';
  } catch {}
}
atualizarTopo();
setInterval(atualizarTopo, 15000);
