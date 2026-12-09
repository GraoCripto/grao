// Texto da atualização semanal do tópico do Bitcointalk (inglês e português), feito com os
// números do servidor. Só gera os arquivos e avisa no ntfy: quem posta é o dono, à mão.
//   node scripts/texto-semanal.mjs            (semana = os 7 dias completos antes de hoje)
//   API=http://127.0.0.1:3040 SAIDA=divulgacao/semanal NTFY=https://ntfy.sh/topico node scripts/texto-semanal.mjs
import fs from 'node:fs';
import path from 'node:path';

const API = process.env.API || 'http://127.0.0.1:3040';
const SAIDA = process.env.SAIDA || path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'divulgacao', 'semanal');
const NTFY = process.env.NTFY || '';
const SITE = 'https://graocripto.com.br';
const TOPICO = 'https://bitcointalk.org/index.php?topic=5601985';
const WEI = 10n ** 18n;

const pedir = async (c) => { const r = await fetch(API + c); if (!r.ok) throw new Error(`${c}: ${r.status}`); return r.json(); };
const [estado, numeros, ranking, hist, epocas] = await Promise.all([
  pedir('/api/estado'), pedir('/api/numeros'), pedir('/api/ranking'), pedir('/api/historico'), pedir('/api/epocas?limite=100'),
]);

// números nos dois formatos
const sep = (en) => (n) => Math.round(Number(n)).toLocaleString(en ? 'en-US' : 'pt-BR');
const grao = (en) => (wei) => sep(en)(BigInt(wei) / WEI);
const taxa = (en) => (h) => (h >= 1e9 ? (h / 1e9).toLocaleString(en ? 'en-US' : 'pt-BR', { maximumFractionDigits: 2 }) + ' GH/s' : h >= 1e6 ? (h / 1e6).toLocaleString(en ? 'en-US' : 'pt-BR', { maximumFractionDigits: 1 }) + ' MH/s' : Math.round(h / 1e3) + ' kH/s');
const curto = (a) => a.slice(0, 6) + '…' + a.slice(-4);
const FUSO = 'America/Sao_Paulo';
const data = (unix, en) => new Date(unix * 1000).toLocaleDateString(en ? 'en-GB' : 'pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: FUSO });
const dataHora = (unix, en) => new Date(unix * 1000).toLocaleString(en ? 'en-GB' : 'pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: en ? 'UTC' : FUSO }) + (en ? ' UTC' : '');

// a semana: os 7 dias completos (meia-noite de Brasília) antes de hoje
const hoje = Number(process.env.HOJE) || Math.floor((estado.agora - estado.inicio) / 86400); // HOJE=n só para teste
// a primeira semana começa no dia do lançamento (06/12/2026, domingo), então tem 8 dias
const de = hoje - 7 <= 1 ? 0 : hoje - 7, ate = hoje - 1; // dias da rede, inclusive
if (hoje < 7 && !process.env.HOJE) { console.log('ainda não fechou a primeira semana'); process.exit(0); }
const ini = estado.inicio + de * 86400, fim = estado.inicio + hoje * 86400;
const dias = hist.dias.filter((d) => d.dia >= de && d.dia <= ate);
const blocosAntes = hist.dias.filter((d) => d.dia < de).reduce((s, d) => s + d.blocos, 0);
const blocosSemana = dias.reduce((s, d) => s + d.blocos, 0);
const primeiroDaSemana = blocosAntes + 1, ultimoDaSemana = blocosAntes + blocosSemana;
const pesoH = dias.reduce((s, d) => s + d.hashrate * d.blocos, 0);
const velocidade = blocosSemana ? pesoH / blocosSemana : 0;
const ativos = ranking.filter((r) => r.ultimoBloco >= primeiroDaSemana && r.primeiroBloco <= ultimoDaSemana);
const novos = ranking.filter((r) => r.primeiroBloco >= primeiroDaSemana && r.primeiroBloco <= ultimoDaSemana);
const melhorDia = dias.reduce((a, d) => (!a || d.blocos > a.blocos ? d : a), null);
const marcos = hist.marcos.filter((m) => m.atingido && m.em >= ini && m.em < fim);
const proxMarco = hist.marcos.find((m) => !m.atingido);
const regs = epocas.filter((e) => e.criada_em >= ini && e.criada_em < fim).sort((a, b) => a.numero - b.numero);
const totalMinerado = BigInt(numeros.mineradoPelosBlocos);
const top = ranking.slice(0, 3);
const parte = (r) => (totalMinerado > 0n ? Number((BigInt(r.total) * 10000n) / totalMinerado) / 100 : 0);
const rede = numeros.rede || {};
const nomesMarco = {
  1: ['first block', 'primeiro bloco'], 1440: ['one day of blocks (1,440)', 'um dia de blocos (1.440)'], 10080: ['one week of blocks (10,080)', 'uma semana de blocos (10.080)'],
  100000: ['100,000 blocks', '100 mil blocos'], 525600: ['one year of blocks (525,600)', 'um ano de blocos (525.600)'], 1051200: ['first halving (1,051,200)', 'primeira meia-vida (1.051.200)'],
};

function texto(en) {
  const n = sep(en), g = grao(en), tx = taxa(en);
  const T = (a, b) => (en ? a : b);
  const L = (c) => SITE + (en ? '/en' : '') + c;
  const linhas = [];
  linhas.push(`[b]${T('Weekly update', 'Atualização semanal')} — ${data(ini, en)} ${T('to', 'a')} ${data(fim - 1, en)}[/b]`, '');
  linhas.push(`[b]${T('Mining', 'Mineração')}[/b]`, '[list]');
  linhas.push(`[li]${T(`Blocks this week: [b]${n(blocosSemana)}[/b] (blocks ${n(primeiroDaSemana)}–${n(ultimoDaSemana)}), mined on ${dias.length} of ${ate - de + 1} days. Total since launch: ${n(hist.blocos)}.`, `Blocos na semana: [b]${n(blocosSemana)}[/b] (blocos ${n(primeiroDaSemana)} a ${n(ultimoDaSemana)}), com mineração em ${dias.length} dos ${ate - de + 1} dias. Total desde o lançamento: ${n(hist.blocos)}.`)}[/li]`);
  if (melhorDia) linhas.push(`[li]${T(`Best day: ${data(melhorDia.inicio, en)}, ${n(melhorDia.blocos)} blocks (max 1,440).`, `Melhor dia: ${data(melhorDia.inicio, en)}, com ${n(melhorDia.blocos)} blocos (máximo 1.440).`)}[/li]`);
  linhas.push(`[li]${T(`Miners active this week: [b]${ativos.length}[/b]${novos.length ? `, ${novos.length} of them new. Welcome!` : '.'}`, `Mineradores ativos na semana: [b]${ativos.length}[/b]${novos.length ? `, ${novos.length} deles novos. Bem-vindos!` : '.'}`)}[/li]`);
  if (velocidade) linhas.push(`[li]${T(`Average network speed: ${tx(velocidade)}.`, `Velocidade média da rede: ${tx(velocidade)}.`)}[/li]`);
  linhas.push(`[li]${T(`Current block reward: ${g(numeros.recompensaAtual)} GRAO.`, `Recompensa atual por bloco: ${g(numeros.recompensaAtual)} GRAO.`)}[/li]`);
  linhas.push('[/list]', '');
  if (top.length) {
    linhas.push(`[b]${T('Top miners (all time)', 'Quem mais minerou (desde o início)')}[/b]`, '[list]');
    for (const r of top) linhas.push(`[li][tt]${curto(r.conta)}[/tt]${r.conta === estado.criador ? T(' (me, the creator)', ' (eu, o criador)') : ''}: ${g(r.total)} GRAO (${parte(r).toLocaleString(en ? 'en-US' : 'pt-BR')}%)[/li]`);
    linhas.push('[/list]', `${T('Full ranking with badges', 'Ranking completo com as medalhas')}: [url=${L('/transparencia')}]${T('Transparency', 'Transparência')}[/url]`, '');
  }
  linhas.push(`[b]${T('Registrations and withdrawals', 'Registros e saques')}[/b]`, '[list]');
  if (regs.length) {
    for (const r of regs) linhas.push(`[li]${T(`Registration #${r.numero}: blocks 1–${n(r.blocos)}, ${g(r.distribuido)} GRAO, ${r.valeu ? 'valid since' : 'valid at'} ${dataHora(r.valida_em, en)}.`, `Registro #${r.numero}: blocos 1 a ${n(r.blocos)}, ${g(r.distribuido)} GRAO, ${r.valeu ? 'valendo desde' : 'vale em'} ${dataHora(r.valida_em, en)}.`)}[/li]`);
  } else linhas.push(`[li]${T('No new registration this week.', 'Nenhum registro novo nesta semana.')}[/li]`);
  if (rede.sacado !== undefined) linhas.push(`[li]${T(`Withdrawn so far: ${g(rede.sacado)} GRAO of ${g(rede.registradoSacavel)} withdrawable. Mined in total: ${g(totalMinerado)} GRAO.`, `Sacado até agora: ${g(rede.sacado)} GRAO de ${g(rede.registradoSacavel)} sacáveis. Minerado no total: ${g(totalMinerado)} GRAO.`)}[/li]`);
  if (BigInt(numeros.queimadoEmPagamentos || 0) > 0n) linhas.push(`[li]${T(`Burned in payments: ${g(numeros.queimadoEmPagamentos)} GRAO.`, `Queimado em pagamentos: ${g(numeros.queimadoEmPagamentos)} GRAO.`)}[/li]`);
  linhas.push('[/list]', '');
  if (marcos.length || proxMarco) {
    linhas.push(`[b]${T('Milestones', 'Marcos')}[/b]`, '[list]');
    for (const m of marcos) linhas.push(`[li]${T('Reached', 'Atingido')}: ${nomesMarco[m.bloco]?.[en ? 0 : 1] || n(m.bloco)} (${data(m.em, en)}).[/li]`);
    if (proxMarco) linhas.push(`[li]${T('Next', 'Próximo')}: ${nomesMarco[proxMarco.bloco]?.[en ? 0 : 1] || n(proxMarco.bloco)}, ${T(`${n(proxMarco.bloco - hist.blocos)} blocks to go`, `faltam ${n(proxMarco.bloco - hist.blocos)} blocos`)}.[/li]`);
    linhas.push('[/list]', '');
  }
  linhas.push(`[url=${L('/minerar')}]${T('Mine', 'Minerar')}[/url] | [url=${L('/ao-vivo')}]${T('Live', 'Ao vivo')}[/url] | [url=${L('/blocos')}]${T('Blocks', 'Blocos')}[/url] | [url=${L('/conferir')}]${T('Verify everything', 'Conferir tudo')}[/url]`);
  linhas.push('', T('As always: an experiment, no promise of price or return.', 'Como sempre: é um experimento, sem promessa de preço nem de lucro.'));
  return linhas.join('\n');
}

const nome = new Date(fim * 1000).toLocaleDateString('sv-SE', { timeZone: FUSO }); // AAAA-MM-DD
fs.mkdirSync(SAIDA, { recursive: true });
const cab = (onde) => `ONDE POSTAR: ${onde} (botão "reply"). Colar tudo abaixo da linha.\nGerado em ${new Date().toLocaleString('pt-BR', { timeZone: FUSO })} a partir dos números do servidor. Confira antes de postar.\n${'-'.repeat(80)}\n`;
const arqEN = path.join(SAIDA, `${nome}-en.txt`), arqPT = path.join(SAIDA, `${nome}-pt.txt`);
fs.writeFileSync(arqEN, cab(`tópico em inglês ${TOPICO}`) + texto(true) + '\n');
fs.writeFileSync(arqPT, cab('tópico em português (Local > Português)') + texto(false) + '\n');
console.log(`gerado: ${arqEN} e ${arqPT}`);

if (NTFY) {
  const resumo = `Semana ${data(ini, false)} a ${data(fim - 1, false)}: ${sep(false)(blocosSemana)} blocos, ${ativos.length} mineradores ativos (${novos.length} novos). Textos prontos em divulgacao/semanal/${nome}-en.txt e -pt.txt: peça ao Claude para mostrar e cole no tópico.`;
  await fetch(NTFY, { method: 'POST', body: resumo, headers: { Title: 'GRAO: atualização semanal pronta', Tags: 'seedling' } }).catch((e) => console.error('ntfy:', e.message));
}
