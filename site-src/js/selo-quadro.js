// O selo de verdade, dentro de um iframe do próprio Grão (ver selo.js): a chave da identidade
// temporária fica no armazenamento da origem do Grão, fora do alcance do site hospedeiro (M4).
import { comVersao } from './versao.js';
import { criarCliente } from '../../comum/cliente.js';
import { formatarGrao } from '../../comum/curva.js';
import { criarIdentidade, contaSalva, salvarConta, ehIdentidadeLocal, assinarVinculo } from './identidade.js';

const q = (s) => document.querySelector(s);
const posicao = new URLSearchParams(location.search).get('posicao') === 'esquerda' ? 'esquerda' : 'direita';
document.body.classList.add(posicao);
// a largura da página de fora (o iframe começa pequeno, então 100vw aqui dentro não serve de limite)
const fora = Number(new URLSearchParams(location.search).get('fora')) || 0;
if (fora >= 200) document.documentElement.style.setProperty('--fora', fora + 'px');
const celular = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const pilula = q('.pilula'), painel = q('.painel'), acao = q('.acao');
let cliente = null, conta = contaSalva();

// avisa a página de fora do tamanho que o selo precisa
function avisarTamanho() {
  const r = q('#caixa').getBoundingClientRect();
  parent.postMessage({ tipo: 'grao-selo-tamanho', largura: Math.ceil(r.width) + 16, altura: Math.ceil(r.height) + 16 }, '*');
}
new ResizeObserver(avisarTamanho).observe(q('#caixa'));

function minhaConta() {
  if (conta) return conta;
  conta = criarIdentidade().address.toLowerCase();
  salvarConta(conta);
  return conta;
}

async function atualizar() {
  if (!conta) return;
  try {
    const r = await fetch(`/api/conta/${conta}`).then((x) => x.json());
    q('.ganho').textContent = formatarGrao(r.minerado, 4);
    const temporaria = ehIdentidadeLocal(conta) && r.destino === conta;
    q('.alerta').hidden = !temporaria;
  } catch {}
}

pilula.onclick = () => { painel.hidden = !painel.hidden; pilula.setAttribute('aria-expanded', String(!painel.hidden)); if (!painel.hidden) atualizar(); };
q('.fechar').onclick = () => { painel.hidden = true; pilula.setAttribute('aria-expanded', 'false'); };

function iniciar() {
  try { minhaConta(); } catch (e) { q('.estado').textContent = 'Não deu para criar a carteira: ' + e.message; return; }
  cliente = criarCliente({
    api: '',
    conta,
    trabalhadores: 1,
    duty: celular ? 0.3 : 0.5,
    criarTrabalhador(aoMensagem) {
      const w = new Worker(comVersao('/js/trabalhador.js'));
      w.onmessage = (ev) => aoMensagem(ev.data);
      return { enviar: (m) => w.postMessage(m), encerrar: () => w.terminate() };
    },
    aoAtualizar(e) {
      q('.estado').textContent = e.erro ? e.erro : e.pausado ? 'Pausado' : e.rodando ? `Minerando · ${e.mineradoresAgora} agora` : 'Parado';
      q('.minuto').textContent = e.rodando ? `próximo bloco em ${e.segundosRestantes}s` : '';
      pilula.classList.toggle('ativo', e.rodando && !e.pausado);
    },
  });
  cliente.iniciar();
  acao.textContent = 'Parar';
  acao.classList.add('parar');
  q('.txt').textContent = '⛏ Minerando GRAO';
  atualizar();
}

async function parar() {
  const c = cliente; cliente = null;
  acao.textContent = 'Começar a minerar';
  acao.classList.remove('parar');
  q('.txt').textContent = '⛏ Minerar GRAO';
  pilula.classList.remove('ativo');
  if (c) await c.parar();
  atualizar();
}

acao.onclick = () => (cliente ? parar() : iniciar());
document.addEventListener('visibilitychange', () => { if (cliente) cliente.pausar(document.hidden); });
setInterval(() => { if (!painel.hidden) atualizar(); }, 30000);

q('.ligar').onclick = async () => {
  const destino = q('.destino').value.trim().toLowerCase();
  const st = q('.ligar-status');
  if (!/^0x[0-9a-f]{40}$/.test(destino)) { st.textContent = 'Endereço inválido.'; return; }
  try {
    const v = await fetch(`/api/vinculo/${conta}`).then((x) => x.json());
    const assinatura = await assinarVinculo(conta, destino, v.proxima);
    const r = await fetch('/api/vincular', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ conta, destino, assinatura, ordem: v.proxima }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.erro || r.status);
    st.textContent = 'Pronto! Tudo o que esta identidade minerou vai para a sua carteira no próximo registro.';
    atualizar();
  } catch (e) { st.textContent = 'Não deu certo: ' + e.message; }
};
