// Carteira GRAO do navegador (página Minha carteira): criar, recuperar, senha, cópia de segurança,
// receber (QR) e enviar sem taxa. A chave nunca sai daqui: o servidor só recebe as assinaturas
// do envio (ver servidor/src/patrocinio.js).
import { parseUnits } from 'viem';
import qrcode from 'qrcode-generator';
import { $, pedir, estado, formatarGrao, ehEndereco, t, EN, erroTxt, exploradorTx } from './util.js';
import {
  enderecoLocal, estaTrancada, temSenha, temFrase, copiaGuardada, marcarCopiaGuardada, criarCarteira, recuperarCarteira,
  copiaDeSeguranca, definirSenha, destrancar, tirarSenha, esquecerCarteira, assinarEnvio, salvarConta,
} from './identidade.js';

let saldoAtual = null; // wei de GRAO na carteira
let aoMudar = () => {};

/** número digitado ("1.234,5" em português, "1,234.5" em inglês) → wei */
export function lerValor(txt) {
  let s = String(txt || '').trim().replace(/\s/g, '');
  s = EN ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{0,18})?$/.test(s)) return null;
  const v = parseUnits(s, 18);
  return v > 0n ? v : null;
}

function grao4(e, wei) {
  const txt = formatarGrao(wei, 4);
  const sep = EN ? '.' : ',';
  const i = txt.lastIndexOf(sep);
  const dec = document.createElement('span');
  dec.className = 'dec';
  dec.textContent = i < 0 ? '' : txt.slice(i);
  e.replaceChildren(i < 0 ? txt : txt.slice(0, i), dec);
}

function mostrar(qual) {
  for (const id of ['cw-nova', 'cw-trancada', 'cw-aberta']) $(id).classList.toggle('oculto', id !== qual);
}

function abrirPainel(id) {
  for (const p of document.querySelectorAll('.cw-painel')) p.classList.toggle('oculto', p.id !== id || !p.classList.contains('oculto'));
  for (const b of document.querySelectorAll('.cw-acoes [data-painel]')) b.classList.toggle('ativo', b.dataset.painel === id && !$(id).classList.contains('oculto'));
  if (id === 'cw-receber') desenharQr();
  if (id === 'cw-senha') atualizarSenha();
}

function desenharQr() {
  const q = qrcode(0, 'M');
  q.addData(enderecoLocal());
  q.make();
  $('cw-qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

function atualizarSenha() {
  const com = temSenha();
  $('cw-senha-botao').textContent = com ? t('Trocar a senha', 'Change password') : t('Pôr senha', 'Set password');
  $('cw-senha-tirar').classList.toggle('oculto', !com);
}

/** Depois de um saque ou envio confirmado, `esperarMudar` insiste por até 30 s: a rede pública às vezes
 *  ainda responde o saldo de antes. */
export async function atualizarSaldo(esperarMudar = false) {
  const end = enderecoLocal();
  if (!end || $('cw-aberta').classList.contains('oculto')) return;
  const antes = saldoAtual;
  for (let i = 0; ; i++) {
    let falhou = false;
    try {
      const s = await pedir(`/api/saldo/${end.toLowerCase()}`);
      if (enderecoLocal() !== end) return; // trocou de carteira enquanto esperava
      saldoAtual = BigInt(s.grao);
      grao4($('cw-grao'), saldoAtual);
    } catch { falhou = true; if (!esperarMudar) $('cw-grao').textContent = '—'; }
    if (!esperarMudar || i >= 14 || (!falhou && saldoAtual !== antes)) return;
    await new Promise((ok) => setTimeout(ok, 2000));
  }
}

export function desenhar() {
  const end = enderecoLocal();
  if (!end) { mostrar('cw-nova'); return; }
  if (estaTrancada()) {
    mostrar('cw-trancada');
    $('cw-trancada-end').textContent = end;
    return;
  }
  mostrar('cw-aberta');
  $('cw-endereco').textContent = end;
  $('cw-endereco-2').textContent = end;
  $('cw-aviso-copia').classList.toggle('oculto', copiaGuardada());
  $('cw-ir-copia').textContent = temFrase() ? t('Ver as 12 palavras', 'Show the 12 words') : t('Ver a chave secreta', 'Show the secret key');
  atualizarSaldo();
}

async function esperarTx(hash, st, prefixo) {
  for (let i = 0; i < 60; i++) {
    const r = await pedir(`/api/taxas/tx/${hash}`).catch(() => null);
    if (r && r.estado === 'ok') return true;
    if (r && r.estado === 'falhou') return false;
    st.textContent = prefixo + '.'.repeat((i % 3) + 1);
    await new Promise((ok) => setTimeout(ok, 2000));
  }
  return null;
}

function linkTx(st, chainId, hash) {
  const url = exploradorTx(chainId, hash);
  if (!url) return;
  const a = document.createElement('a');
  a.href = url; a.rel = 'noopener'; a.textContent = t('Ver na rede', 'View on chain');
  st.append(' ', a);
}

async function enviar() {
  const st = $('cw-enviar-status');
  const b = $('cw-enviar-botao');
  const para = $('cw-para').value.trim();
  const valor = lerValor($('cw-valor').value);
  if (!ehEndereco(para)) { st.textContent = t('Endereço de destino inválido.', 'Invalid destination address.'); return; }
  if (para.toLowerCase() === enderecoLocal().toLowerCase()) { st.textContent = t('Esse é o endereço desta própria carteira.', 'That is this wallet\'s own address.'); return; }
  if (!valor) { st.textContent = t('Digite quantos GRAO quer enviar.', 'Type how many GRAO to send.'); return; }
  if (saldoAtual !== null && valor > saldoAtual) { st.textContent = t('Saldo insuficiente.', 'Not enough balance.'); return; }
  const confirma = t(`Enviar ${formatarGrao(valor, 4)} GRAO para ${para}?\n\nConfira o endereço: envio na blockchain não tem volta.`, `Send ${formatarGrao(valor, 4)} GRAO to ${para}?\n\nCheck the address: a blockchain transfer cannot be undone.`);
  if (!confirm(confirma)) return;
  b.disabled = true;
  try {
    st.textContent = t('Preparando…', 'Preparing…');
    const [e, tx, s] = await Promise.all([estado(), pedir(`/api/taxas?conta=${enderecoLocal().toLowerCase()}`), pedir(`/api/saldo/${enderecoLocal().toLowerCase()}`)]);
    if (!tx.ativo) throw new Error(t('o envio sem taxa está pausado agora. Tente mais tarde, ou importe as 12 palavras na MetaMask e envie por lá, pagando a taxa', 'fee-free sending is paused right now. Try later, or import the 12 words into MetaMask and send from there, paying the fee'));
    $('cw-limite').textContent = tx.enviosPorDia;
    const prazo = Math.floor(Date.now() / 1000) + 10 * 60;
    const corpo = await assinarEnvio({ contrato: e.contrato, chainId: e.chainId, pagador: tx.pagador, para, valor, nonce: s.nonce, prazo });
    st.textContent = t('Enviando (o Grão paga a taxa)…', 'Sending (Grão pays the fee)…');
    const r = await pedir('/api/enviar-sem-taxa', corpo);
    const ok = await esperarTx(r.tx, st, t('Enviado, esperando a rede confirmar', 'Sent, waiting for the network to confirm'));
    st.textContent = ok === true ? t('Pronto! O GRAO foi enviado.', 'Done! The GRAO was sent.')
      : ok === false ? t('A rede recusou o envio. Nada saiu da sua carteira.', 'The network rejected the transfer. Nothing left your wallet.')
      : t('Enviado, mas a confirmação está demorando. Confira o saldo daqui a pouco.', 'Sent, but the confirmation is taking a while. Check the balance in a moment.');
    linkTx(st, e.chainId, r.tx);
    if (ok) { $('cw-valor').value = ''; }
    atualizarSaldo(ok === true);
    aoMudar();
  } catch (err) {
    st.textContent = t('Não foi enviado: ', 'Not sent: ') + erroTxt(err.message);
  } finally { b.disabled = false; }
}

export function iniciarCarteiraNavegador({ quandoMudar } = {}) {
  if (quandoMudar) aoMudar = quandoMudar;

  $('cw-criar').onclick = () => {
    try {
      const end = criarCarteira();
      salvarConta(end.toLowerCase());
      desenhar();
      abrirPainel('cw-copia');
      $('cw-status').textContent = t('Carteira criada! Agora anote as 12 palavras (abaixo) antes de qualquer coisa.', 'Wallet created! Now write down the 12 words (below) before anything else.');
      aoMudar(end);
    } catch (e) { $('cw-nova-status').textContent = erroTxt(e.message); }
  };
  $('cw-abrir-recuperar').onclick = () => $('cw-recuperar').classList.toggle('oculto');
  $('cw-recuperar-botao').onclick = () => {
    try {
      const end = recuperarCarteira($('cw-frase').value);
      $('cw-frase').value = '';
      salvarConta(end.toLowerCase());
      desenhar();
      $('cw-status').textContent = t('Carteira recuperada.', 'Wallet restored.');
      aoMudar(end);
    } catch (e) { $('cw-nova-status').textContent = erroTxt(e.message); }
  };
  $('cw-destrancar').onclick = async () => {
    try { await destrancar($('cw-senha-entrar').value); $('cw-senha-entrar').value = ''; desenhar(); }
    catch (e) { $('cw-trancada-status').textContent = t('Senha errada.', 'Wrong password.'); }
  };
  $('cw-senha-entrar').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') $('cw-destrancar').click(); });

  for (const b of document.querySelectorAll('.cw-acoes [data-painel]')) b.onclick = () => abrirPainel(b.dataset.painel);
  $('cw-ir-copia').onclick = () => abrirPainel('cw-copia');
  $('cw-copiar').onclick = async () => {
    try { await navigator.clipboard.writeText(enderecoLocal()); $('cw-copiar').textContent = t('Copiado!', 'Copied!'); }
    catch { $('cw-copiar').textContent = t('Selecione e copie', 'Select and copy'); }
    setTimeout(() => { $('cw-copiar').textContent = t('Copiar', 'Copy'); }, 2000);
  };

  $('cw-tudo').onclick = () => { if (saldoAtual !== null) $('cw-valor').value = formatarGrao(saldoAtual, 18).replace(EN ? /,/g : /\./g, ''); };
  $('cw-enviar-botao').onclick = enviar;

  $('cw-sozinho').onchange = () => { $('cw-mostrar-copia').disabled = !$('cw-sozinho').checked; };
  $('cw-mostrar-copia').onclick = () => {
    try {
      const c = copiaDeSeguranca();
      const frase = c.tipo === 'frase';
      $('cw-palavras').replaceChildren(...(frase ? c.texto.split(' ').map((p) => { const li = document.createElement('li'); li.textContent = p; return li; }) : []));
      $('cw-palavras').classList.toggle('oculto', !frase);
      $('cw-copia-chave-txt').classList.toggle('oculto', frase);
      $('cw-chave').classList.toggle('oculto', frase);
      $('cw-chave').textContent = frase ? '' : c.texto;
      $('cw-copia-caixa').classList.remove('oculto');
    } catch (e) { $('cw-status').textContent = erroTxt(e.message); }
  };
  $('cw-guardei').onclick = () => {
    marcarCopiaGuardada();
    $('cw-palavras').replaceChildren(); $('cw-chave').textContent = '';
    $('cw-copia-caixa').classList.add('oculto');
    $('cw-sozinho').checked = false; $('cw-mostrar-copia').disabled = true;
    abrirPainel('cw-copia');
    desenhar();
    $('cw-status').textContent = t('Ótimo. Guarde o papel num lugar seguro.', 'Great. Keep the paper somewhere safe.');
  };

  $('cw-senha-botao').onclick = async () => {
    const st = $('cw-senha-status');
    try { await definirSenha($('cw-senha-nova').value); $('cw-senha-nova').value = ''; st.textContent = t('Senha definida. Ao abrir o site de novo, ela vai ser pedida.', 'Password set. It will be asked for next time you open the site.'); atualizarSenha(); }
    catch (e) { st.textContent = erroTxt(e.message); }
  };
  $('cw-senha-tirar').onclick = () => {
    const st = $('cw-senha-status');
    try { tirarSenha(); st.textContent = t('Senha tirada.', 'Password removed.'); atualizarSenha(); }
    catch (e) { st.textContent = erroTxt(e.message); }
  };

  $('cw-esquecer-ok').onchange = () => { $('cw-esquecer').disabled = !$('cw-esquecer-ok').checked; };
  $('cw-esquecer').onclick = () => {
    if (!confirm(t('Apagar a carteira deste navegador? Sem as 12 palavras, o GRAO dela fica perdido.', 'Delete the wallet from this browser? Without the 12 words, its GRAO is lost.'))) return;
    esquecerCarteira();
    $('cw-esquecer-ok').checked = false; $('cw-esquecer').disabled = true;
    desenhar();
    aoMudar(null);
  };

  desenhar();
}
