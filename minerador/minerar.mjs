// Minerador de Grão (GRAO) para computador (Windows, Linux, Mac). Código aberto.
//
// Uso:  node graominer.cjs <seu endereço 0x...> [leve|medio|maximo]   (ou light|medium|max)
//   Mensagens em português se o sistema estiver em português; senão em inglês (GRAO_IDIOMA=pt|en força).
//   O GRAO minerado fica no seu endereço (o mesmo da MetaMask). Nenhuma chave é pedida.
//   leve   = 1 núcleo a meia força (padrão; quase não esquenta)
//   medio  = metade dos núcleos
//   maximo = todos os núcleos menos um
//   SERVIDOR=https://...  troca o servidor (padrão: o oficial)
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { iniciarTrabalhador } from '../comum/trabalhador.js';
import { criarCliente } from '../comum/cliente.js';
import { formatarGrao } from '../comum/curva.js';

const VALIDO = /^0x[0-9a-fA-F]{40}$/;
const MODOS = ['leve', 'medio', 'maximo'];
// nomes em inglês também valem
const APELIDOS = { light: 'leve', low: 'leve', medium: 'medio', med: 'medio', max: 'maximo', maximum: 'maximo', high: 'maximo' };
const normalizarModo = (m) => { const x = String(m || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); return APELIDOS[x] || x; };

// idioma: português se o sistema estiver em português (ou GRAO_IDIOMA=pt), senão inglês (GRAO_IDIOMA=en força)
const idiomaSistema = (process.env.GRAO_IDIOMA || process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || Intl.DateTimeFormat().resolvedOptions().locale || '').toLowerCase();
const PT = idiomaSistema.startsWith('pt');
const t = (pt, en) => (PT ? pt : en);
const NOME_MODO = { leve: t('leve', 'light'), medio: t('médio', 'medium'), maximo: t('máximo', 'max') };
const ERROS_EN = { 'sem conexão com o servidor': 'no connection to the server', 'a mineração ainda não começou': 'mining has not started yet' };
const fmtGrao = (wei, casas) => { const s = formatarGrao(wei, casas); return PT ? s : s.replace(/\./g, '\u0000').replace(/,/g, '.').replace(/\u0000/g, ','); };
const SERVIDOR_PADRAO = typeof SERVIDOR_PADRAO_DEFINIDO !== 'undefined' ? SERVIDOR_PADRAO_DEFINIDO : 'https://graocripto.com.br';

if (!isMainThread) {
  const receber = iniciarTrabalhador((m) => parentPort.postMessage(m));
  parentPort.on('message', receber);
} else {
  principal();
}

function modoParaConfig(modo) {
  const n = os.cpus().length;
  if (modo === 'maximo') return { trabalhadores: Math.max(1, n - 1), duty: 1 };
  if (modo === 'medio') return { trabalhadores: Math.max(1, Math.floor(n / 2)), duty: 0.8 };
  return { trabalhadores: 1, duty: 0.5 };
}

function fmtTaxa(h) {
  if (h >= 1e6) return (PT ? (h / 1e6).toFixed(2).replace('.', ',') : (h / 1e6).toFixed(2)) + ' MH/s';
  return Math.round(h / 1000) + ' kH/s';
}

// número que veio do servidor: só aparece se for inteiro (texto cru pode levar códigos de controle ao terminal)
const inteiroOu = (x) => (Number.isInteger(x) ? x : '?');

/** Sem endereço na linha de comando (dois cliques no Windows): pergunta, e lembra em endereco.txt. */
async function perguntar(pasta) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const readline = await import('node:readline/promises');
  const salvo = path.join(pasta, 'endereco.txt');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let conta = '';
  try { conta = fs.readFileSync(salvo, 'utf8').trim(); } catch {}
  if (VALIDO.test(conta)) {
    console.log(t(`Endereço salvo: ${conta}`, `Saved address: ${conta}`));
    console.log(t('(para trocar, apague o arquivo endereco.txt desta pasta)\n', '(to change it, delete the file endereco.txt in this folder)\n'));
  } else {
    console.log(t('Cole o endereço da sua carteira (MetaMask, rede Base). Ele começa com 0x.', 'Paste your wallet address (MetaMask, Base network). It starts with 0x.'));
    console.log(t('O minerador nunca pede senha, chave nem as 12 palavras: só o endereço, para onde vai o GRAO.\n', 'The miner never asks for a password, private key or seed phrase: only the address where your GRAO goes.\n'));
    for (;;) {
      conta = (await rl.question(t('Endereço: ', 'Address: '))).trim();
      if (VALIDO.test(conta)) break;
      console.log(t('Endereço inválido: precisa começar com 0x e ter 42 caracteres. Tente de novo.', 'Invalid address: it must start with 0x and have 42 characters. Try again.'));
    }
    try { fs.writeFileSync(salvo, conta + '\n'); } catch {}
  }
  let modo = '';
  for (;;) {
    modo = normalizarModo((await rl.question(t('Intensidade: leve, medio ou maximo (Enter = leve): ', 'Intensity: light, medium or max (Enter = light): '))) || 'leve');
    if (MODOS.includes(modo)) break;
    console.log(t('Escreva leve, medio ou maximo.', 'Type light, medium or max.'));
  }
  rl.close();
  console.log('');
  return { conta, modo };
}

async function principal() {
  const arquivo = typeof __filename !== 'undefined' ? __filename : fileURLToPath(import.meta.url);
  let conta = process.argv[2];
  let modo = normalizarModo(process.argv[3] || 'leve');
  if (!conta && process.stdin.isTTY) ({ conta, modo } = await perguntar((await import('node:path')).dirname(arquivo)));
  if (!conta || !VALIDO.test(conta)) {
    console.log(t('Uso: graominer <seu endereço 0x...> [leve|medio|maximo]\n', 'Usage: graominer <your 0x... address> [light|medium|max]\n'));
    console.log(t('Cole o endereço da sua carteira (MetaMask ou outra compatível com a rede Base).', 'Use your wallet address (MetaMask or any wallet that supports the Base network).'));
    console.log(t('O minerador nunca pede senha nem chave: ele só precisa saber para onde mandar o GRAO.', 'The miner never asks for a password or private key: it only needs to know where to send the GRAO.'));
    process.exit(1);
  }
  if (!MODOS.includes(modo)) modo = 'leve';
  try { os.setPriority(19); } catch {}
  const api = (process.env.SERVIDOR || SERVIDOR_PADRAO).replace(/\/$/, '');
  const { trabalhadores, duty } = modoParaConfig(modo);

  console.log(t(`Grão | minerando para ${conta}`, `GRAO | mining for ${conta}`));
  console.log(t(`modo ${NOME_MODO[modo]}: ${trabalhadores} núcleo(s) a ${Math.round(duty * 100)}% | prioridade baixa | servidor ${api}`,
    `${NOME_MODO[modo]} mode: ${trabalhadores} core(s) at ${Math.round(duty * 100)}% | low priority | server ${api}`));
  console.log(t('Ctrl+C para parar.\n', 'Ctrl+C to stop.\n'));

  let ultimoMinuto = null;
  const cliente = criarCliente({
    api,
    conta,
    trabalhadores,
    duty,
    criarTrabalhador(aoMensagem) {
      const w = new Worker(arquivo);
      w.on('message', aoMensagem);
      w.on('error', (e) => console.error(t('trabalhador falhou:', 'worker failed:'), e.message));
      return { enviar: (m) => w.postMessage(m), encerrar: () => w.terminate() };
    },
    aoAtualizar(e) {
      if (e.erro) {
        // redirecionamento (o código é um número posto pelo cliente, não texto do servidor)
        const r = /^o servidor mandou um redirecionamento \(HTTP (\w+)\)/.exec(e.erro);
        if (r) console.log(t(`aviso: ${e.erro}; se o servidor mudou de endereço, use o endereço novo em SERVIDOR=`, `warning: the server sent a redirect (HTTP ${r[1]}), which is not followed; if the server moved, set SERVIDOR= to its new address`));
        else console.log(t(`aviso: ${e.erro}`, `warning: ${ERROS_EN[e.erro] || e.erro}`));
        return;
      }
      if (e.minuto !== ultimoMinuto && ultimoMinuto !== null) setTimeout(mostrarSaldo, 15000); // espera o bloco fechar
      ultimoMinuto = e.minuto;
    },
    aoLog: (m) => console.log(PT ? m : m.replace(/^shares do minuto (\d+) chegaram tarde$/, 'shares for minute $1 arrived late')),
  });

  async function mostrarSaldo() {
    try {
      const r = await fetch(`${api}/api/conta/${conta.toLowerCase()}`, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
      const c = await r.json();
      const e = cliente.estado();
      const ult = c.ultimos?.[0];
      const ganhoUlt = ult ? t(` | último bloco ${inteiroOu(ult.bloco)}: +${fmtGrao(ult.ganho, 4)} (${inteiroOu(ult.mineradores)} minerando)`, ` | last block ${inteiroOu(ult.bloco)}: +${fmtGrao(ult.ganho, 4)} (${inteiroOu(ult.mineradores)} mining)`) : '';
      const hora = new Date().toLocaleTimeString(PT ? 'pt-BR' : 'en-GB');
      console.log(t(`${hora} | ${fmtTaxa(e.hashrate)} | shares aceitas ${e.aceitos}${e.recusados ? ` (recusadas ${e.recusados})` : ''} | minerado ${fmtGrao(c.minerado, 4)} GRAO${ganhoUlt}`,
        `${hora} | ${fmtTaxa(e.hashrate)} | shares accepted ${e.aceitos}${e.recusados ? ` (rejected ${e.recusados})` : ''} | mined ${fmtGrao(c.minerado, 4)} GRAO${ganhoUlt}`));
    } catch {
      console.log(t('aviso: não consegui consultar o saldo agora', 'warning: could not check the balance right now'));
    }
  }

  cliente.iniciar();
  let saindo = false;
  const sair = async () => {
    if (saindo) return;
    saindo = true;
    console.log(t('\nparando e enviando as últimas shares...', '\nstopping and sending the last shares...'));
    await cliente.parar();
    await mostrarSaldo();
    process.exit(0);
  };
  process.on('SIGINT', sair);
  process.on('SIGTERM', sair);
}
