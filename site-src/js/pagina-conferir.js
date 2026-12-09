import { conferir } from '../../comum/conferir.js';
import { $, el, inteiro, t } from './util.js';

// na fase de testes (Base Sepolia) a RPC padrão é a da Sepolia; na rede real fica a do HTML
fetch('/api/estado').then((r) => r.json()).then((e) => {
  if (e.chainId === 84532 && $('k-rpc').value === 'https://base-rpc.publicnode.com') $('k-rpc').value = 'https://sepolia.base.org';
}).catch(() => {});

$('k-conferir').onclick = async () => {
  const b = $('k-conferir');
  b.disabled = true;
  $('k-resultado').classList.add('oculto');
  const prog = $('k-progresso');
  try {
    const r = await conferir({ api: location.origin, rpc: $('k-rpc').value.trim(), aoProgresso: (m) => { prog.textContent = m; } });
    prog.textContent = '';
    $('k-resultado').classList.remove('oculto');
    const v = $('k-veredito');
    v.className = r.ok ? 'cartao' : 'aviso erro';
    v.replaceChildren(
      el('h3', { class: r.ok ? 'ok' : 'erro-texto' }, r.ok ? t('✓ Tudo confere com o contrato', '✓ Everything matches the contract') : t(`✗ ${r.problemas.length} problema(s) encontrado(s)`, `✗ ${r.problemas.length} problem(s) found`)),
      el('p', { class: 'suave' }, t(`${inteiro(r.resumo.blocos)} blocos (${inteiro(r.resumo.blocosSemAncora)} ainda sem registro na rede; trabalho conferido share por share em ${inteiro(r.resumo.blocosComTrabalho)}), ${r.resumo.registros} registros, ${r.resumo.saques} saques e ${r.resumo.pagamentos} pagamentos conferidos. Raiz atual no contrato: `, `${inteiro(r.resumo.blocos)} blocks (${inteiro(r.resumo.blocosSemAncora)} not yet registered on chain; work checked share by share in ${inteiro(r.resumo.blocosComTrabalho)}), ${r.resumo.registros} registrations, ${r.resumo.saques} withdrawals and ${r.resumo.pagamentos} payments checked. Current root in the contract: `), el('span', { class: 'mono' }, r.resumo.raizAtual)),
      ...(r.problemas.length ? [el('ul', {}, ...r.problemas.map((p) => el('li', {}, p)))] : []),
      ...(r.avisos.length ? [el('p', { class: 'suave' }, t('Observações:', 'Notes (in Portuguese):')), el('ul', { class: 'suave' }, ...r.avisos.map((a) => el('li', {}, a)))] : []),
    );
    $('k-registros').replaceChildren(...r.registros.map((reg) => {
      const falhas = reg.verificacoes.filter((x) => !x.ok).length;
      return el('details', { class: 'cartao', style: 'margin-top:8px' },
        el('summary', {}, t(`Registro ${reg.numero} (${reg.formato === 'v2' ? 'com diário: divisão refeita do zero' : 'formato antigo: raiz, âncora e totais'}) — ${falhas ? falhas + ' falha(s)' : 'tudo ok'} em ${reg.verificacoes.length} conferências`, `Registration ${reg.numero} (${reg.formato === 'v2' ? 'with log: split redone from scratch' : 'old format: root, anchor and totals'}) — ${falhas ? falhas + ' failure(s)' : 'all ok'} in ${reg.verificacoes.length} checks`)),
        el('ul', { class: 'suave' }, ...reg.verificacoes.map((x) => el('li', {}, (x.ok ? '✓ ' : '✗ ') + x.nome + (x.detalhe && !x.ok ? ' — ' + x.detalhe : '')))),
      );
    }));
  } catch (e) {
    prog.textContent = t('Não deu para terminar a conferência: ', 'Could not finish the verification: ') + (e.shortMessage || e.message) + t('. Tente outra RPC ou de novo daqui a pouco.', '. Try another RPC or again in a little while.');
  } finally { b.disabled = false; }
};
