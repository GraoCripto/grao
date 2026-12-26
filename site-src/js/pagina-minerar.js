import { $, pedir, estado, ehEndereco, formatarGrao, taxa, el, inteiro, hora, curto, t, LOCALE, link, erroTxt } from './util.js';
import { criarIdentidade, contaSalva, salvarConta, ehIdentidadeLocal, copiaGuardada } from './identidade.js';
import { ehCelular, modos, criarMotor, lerMineracao, salvarMineracao, CHAVE_MINERANDO, prefereGpu, salvarPrefGpu, continuarEscondida, salvarContinuarEscondida, temPlaca, pegarTrava } from './motor.js';
import { mostrarConversas } from './conversas.js';

let carregando = false;
let gpuDisponivel = false;
let usarGpu = false;
const modoAtual = () => modos(usarGpu, carregando)[modo];

let modo = lerMineracao()?.modo || 'leve';
let conta = null;
let motor = null; // a mineração rodando nesta aba
let trava = null; // só uma aba do navegador mina por vez (motor.js)
let remoto = false; // ligada, mas rodando em outra aba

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
  $('m-tipo-conta').replaceChildren(...(local
    ? [el('strong', {}, t('Não é a sua MetaMask. ', 'This is not your MetaMask. ')), t('É uma carteira só sua, guardada neste navegador. Você saca e envia sem taxa em ', 'It is a wallet of your own, kept in this browser. You withdraw and send without fees on '), el('a', { href: link('/carteira') }, t('Minha carteira', 'My wallet')), t('. Se preferir, troque pelo endereço da sua MetaMask.', '. If you prefer, switch to your MetaMask address.')]
    : [t('O GRAO minerado vai direto para este endereço.', 'The GRAO you mine goes straight to this address.')]));
  // sem a cópia das palavras, limpar o navegador perde o GRAO: lembra até a pessoa confirmar que anotou
  $('m-guardar').classList.toggle('oculto', !local || copiaGuardada());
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
$('m-sem-carteira').onclick = () => {
  $('m-sem-carteira-erro').textContent = '';
  try { definirConta(criarIdentidade().address, true); }
  catch (e) { $('m-sem-carteira-erro').textContent = t('Não deu para criar: ', 'Could not create it: ') + erroTxt(e.message); }
};
$('m-trocar').onclick = async () => {
  if (motor || remoto) await parar();
  conta = null;
  $('m-sem-conta').classList.remove('oculto');
  $('m-com-conta').classList.add('oculto');
  $('m-iniciar').disabled = true;
};
for (const b of document.querySelectorAll('[data-modo]')) {
  b.onclick = () => {
    modo = b.dataset.modo;
    mostrarModo();
    if (lerMineracao()) salvarMineracao({ conta, modo }); // a barrinha das outras abas acompanha
    if (motor) { const m = modoAtual(); motor.intensidade(m.n, m.duty); }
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

function botaoLigado(v) {
  $('m-iniciar').textContent = v ? t('■ Parar', '■ Stop') : t('⛏ Minerar', '⛏ Mine');
  $('m-iniciar').classList.toggle('ligado', v);
}
function ligarMotor() {
  const m = modoAtual();
  motor = criarMotor({ api: window.GRAO_API || location.origin, conta, n: m.n, duty: m.duty, gpu: usarGpu, aoEstado: aoAtualizar, aoGpuFalhou: gpuFalhou });
  motor.iniciar();
  if (document.hidden && !continuarEscondida()) motor.pausar(true);
}
async function desligarMotor() {
  const c = motor; motor = null;
  if (c) { await c.parar(); mostrar(c.estado()); }
}
function mostrarRemoto() {
  mostrar({ rodando: false, pausado: false, hashrate: 0, sharesMinuto: 0, segundosRestantes: 60, mineradoresAgora: 0, erro: null });
  $('m-status').textContent = t('Minerando em outra aba deste navegador', 'Mining in another tab of this browser');
  $('m-pulso').classList.add('ativo');
}
// outra aba está minerando: quando ela fechar ou sair do site, esta assume (só se estiver à vista)
function esperarTrava() {
  const id = setInterval(async () => {
    if (!remoto) { clearInterval(id); return; }
    if (document.hidden) return;
    const tr = await pegarTrava();
    if (!tr) return;
    if (!remoto) { tr.soltar(); clearInterval(id); return; }
    clearInterval(id);
    remoto = false; trava = tr;
    ligarMotor();
  }, 3000);
}

async function iniciar() {
  if (motor || remoto || !conta) return;
  salvarMineracao({ conta, modo }); // as outras páginas do site continuam a mineração
  botaoLigado(true);
  const tr = await pegarTrava();
  if (!lerMineracao()) { if (tr) tr.soltar(); botaoLigado(false); return; } // parou enquanto esperava
  if (!tr) { remoto = true; mostrarRemoto(); esperarTrava(); return; }
  trava = tr;
  ligarMotor();
}
async function parar() {
  salvarMineracao(null);
  remoto = false;
  botaoLigado(false);
  await desligarMotor();
  if (trava) { trava.soltar(); trava = null; }
  mostrar({ rodando: false, pausado: false, hashrate: 0, sharesMinuto: 0, segundosRestantes: 60, mineradoresAgora: 0, erro: null });
  atualizarSaldo();
}
// troca de placa/processador sem largar a trava nem a marca de ligada
async function reiniciar() { if (!motor) return; await desligarMotor(); ligarMotor(); }
$('m-iniciar').onclick = () => (motor || remoto ? parar() : iniciar());

// parou (ou mudou o ritmo) pela barrinha de outra aba
addEventListener('storage', (ev) => {
  if (ev.key !== CHAVE_MINERANDO && ev.key !== null) return;
  const s = lerMineracao();
  if (!s && (motor || remoto)) { parar(); return; }
  if (s && s.modo !== modo) { modo = s.modo; mostrarModo(); if (motor) { const m = modoAtual(); motor.intensidade(m.n, m.duty); } }
});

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
  await reiniciar();
}
async function trocarGpu(v) {
  usarGpu = v && gpuDisponivel;
  salvarPrefGpu(usarGpu);
  mostrarModo();
  await reiniciar();
}
$('m-gpu').onchange = () => trocarGpu($('m-gpu').checked);

// a opção só aparece se o navegador tiver WebGPU e uma placa; no computador já vem ligada
const placaPronta = (async () => {
  if (await temPlaca()) {
    gpuDisponivel = true;
    usarGpu = prefereGpu();
    $('m-gpu').checked = usarGpu;
    $('m-gpu-caixa').classList.remove('oculto');
    mostrarModo();
    if (motor && usarGpu) await reiniciar(); // começou a minerar antes da placa ser achada
  } else if (!ehCelular) {
    const aviso = $('m-gpu-aviso');
    aviso.textContent = t('Este navegador não liberou a placa de vídeo, então a mineração usa só o processador. No Chrome, veja se "Usar aceleração de gráficos quando disponível" está ligado (Configurações → Sistema) e se o driver da placa está atualizado.', 'This browser did not allow the graphics card, so mining uses only the processor. In Chrome, check that "Use graphics acceleration when available" is on (Settings → System) and that the graphics driver is up to date.');
    aviso.classList.remove('oculto');
  }
})();

// aba escondida ou janela minimizada: pausa, a não ser que a pessoa tenha pedido para continuar
// (no celular a opção vem desligada: o sistema congela a página de qualquer jeito)
$('m-fundo').checked = continuarEscondida();
$('m-fundo').onchange = () => {
  salvarContinuarEscondida($('m-fundo').checked);
  if (motor) motor.pausar(document.hidden && !continuarEscondida());
};
document.addEventListener('visibilitychange', () => { if (motor) motor.pausar(document.hidden && !continuarEscondida()); });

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
setInterval(() => { if (motor) atualizarSaldo(); }, 30000);

// celular: avisa e, no Android, aproveita quando está carregando
if (ehCelular) {
  const p = $('m-celular');
  p.classList.remove('oculto');
  p.textContent = t('No celular, a mineração só acontece com esta página aberta na tela.', 'On a phone, mining only happens while this page is open on the screen.');
  if (navigator.getBattery) navigator.getBattery().then((b) => {
    const att = () => { carregando = b.charging; p.textContent = t('No celular, a mineração só acontece com esta página aberta na tela.', 'On a phone, mining only happens while this page is open on the screen.') + (b.charging ? t(' Carregando: o modo leve usa um pouco mais.', ' Charging: light mode uses a little more.') : ''); if (motor && modo === 'leve') { const m = modoAtual(); motor.intensidade(m.n, m.duty); } };
    b.addEventListener('chargingchange', att); att();
  }).catch(() => {});
}

mostrarModo();
const salva = contaSalva();
if (salva && ehEndereco(salva)) definirConta(salva, ehIdentidadeLocal(salva));
// a mineração estava ligada (nesta página ou em outra do site): continua sozinha, com a placa já escolhida
{
  const lig = lerMineracao();
  if (lig && conta === lig.conta) placaPronta.then(() => iniciar());
}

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

mostrarConversas();
