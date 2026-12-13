// Saques: todos os saques já feitos (evento Sacado, guardado pelo servidor).
import { $, pedir, formatarGrao, inteiro, el, exploradorTx, curto, t, LOCALE, carregarApelidos, nomeOuEndereco } from './util.js';

let mostrando = 20;

async function atualizar() {
  const [r, ap] = await Promise.all([pedir('/api/saques?limite=1000'), carregarApelidos()]);
  $('s-total').textContent = formatarGrao(r.sacado, 0);
  $('s-saques').textContent = inteiro(r.saques);
  $('s-contas').textContent = inteiro(r.contas);
  $('s-lido').textContent = t(`lido até o bloco ${inteiro(r.lidoAteBloco)} da Base`, `read up to Base block ${inteiro(r.lidoAteBloco)}`);
  $('s-lista').replaceChildren(...(r.lista.length ? r.lista.slice(0, mostrando).map((s) => {
    const url = exploradorTx(r.chainId, s.tx);
    return el('tr', {},
      el('td', { class: 'sq-quando' }, s.quando ? new Date(s.quando * 1000).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'),
      el('td', { class: 'sq-quem' }, nomeOuEndereco(s.conta, ap)),
      el('td', { class: 'dir sq-valor' }, formatarGrao(s.valor, 2) + ' GRAO'),
      el('td', { class: 'dir so-largo' }, formatarGrao(s.total, 2)),
      el('td', { class: 'sq-tx' }, url ? el('a', { href: url, rel: 'noopener', class: 'mono' }, curto(s.tx)) : el('span', { class: 'mono' }, curto(s.tx))));
  }) : [el('tr', {}, el('td', { colspan: '5', class: 'suave' }, t('Ninguém sacou ainda.', 'Nobody has withdrawn yet.')))]));
  $('s-mais').hidden = r.lista.length <= mostrando;
}

$('s-mais').onclick = () => { mostrando += 40; atualizar().catch(() => {}); };

atualizar().catch((e) => $('s-lista').replaceChildren(el('tr', {}, el('td', { colspan: '5', class: 'erro-texto' }, e.message))));
setInterval(() => atualizar().catch(() => {}), 60_000);
