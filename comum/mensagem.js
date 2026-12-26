// Mensagem no bloco: quem queima GRAO grava uma frase curta num bloco.
//
// Como funciona (sem mudar o contrato):
//   - o pagamento é a função pagar(recebedor = 0x0, valor, queimaBps = 10000, mineradoresBps = 0, ref),
//     ou seja, 100% do valor é queimado;
//   - ref = keccak256("GRAO-MSG:" + texto) amarra o pagamento ao texto;
//   - o próprio texto (UTF-8) vai colado no fim dos dados da transação. O contrato ignora esses bytes
//     a mais, mas eles ficam gravados para sempre na blockchain, junto com o pagamento.
// O servidor lê o evento Pago, pega o texto da transação, confere o ref e liga a mensagem ao
// próximo bloco. Qualquer um pode refazer essa conferência só com a blockchain.
//
// Bloco escolhido (desde 11/12/2026): o texto gravado começa com "@<bloco>:" (ex.: "@10000:Olá").
// Esse começo entra no ref como o resto do texto, então ninguém consegue trocar o bloco depois, e não
// conta nos 120 caracteres. A mensagem vai para esse bloco se ele ainda não saiu, está livre e é até
// AGENDA_MAX_BLOCOS à frente; se já estiver ocupado, para o próximo livre depois dele; se já passou ou
// está longe demais, para o próximo livre, como uma mensagem sem bloco escolhido.
import { keccak256, toBytes, toHex, hexToBytes, encodeFunctionData, parseAbi } from 'viem';

export const PREFIXO = 'GRAO-MSG:';
export const MAX_CARACTERES = 120;
export const MAX_BYTES = 480;
export const AGENDA_MAX_BLOCOS = 525_600; // um ano de blocos à frente
const AGENDA = /^@([1-9][0-9]{0,8}):/;
/** Texto como vai na transação: com o bloco escolhido na frente, se houver. */
export const comAgenda = (texto, bloco) => (bloco ? `@${bloco}:${texto}` : texto);
/** Separa o bloco escolhido do texto ({ texto, bloco } com bloco null se não houver). */
export function separarAgenda(bruto) {
  const m = AGENDA.exec(bruto);
  return m ? { texto: bruto.slice(m[0].length), bloco: Number(m[1]) } : { texto: bruto, bloco: null };
}
export const ABI_PAGAR = parseAbi(['function pagar(address recebedor, uint256 valor, uint16 queimaBps, uint16 mineradoresBps, bytes32 ref)']);
const ZERO = '0x0000000000000000000000000000000000000000';
// seletor (4 bytes) + 5 argumentos de 32 bytes
const TAMANHO_CHAMADA = 4 + 5 * 32;

/**
 * Limpa e confere o texto. Devolve { texto } ou { erro } (o erro é um código, o site traduz).
 * Regras: espaços juntados, sem quebra de linha nem caracteres invisíveis de controle
 * (o "junta emoji" U+200D é permitido), de 1 a 120 caracteres e no máximo 480 bytes.
 */
export function limparTexto(bruto) {
  const texto = String(bruto ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (!texto) return { erro: 'vazio' };
  if (/[\p{Cc}\p{Co}\p{Cs}]|(?!‍)\p{Cf}/u.test(texto)) return { erro: 'caractere' };
  if ([...texto].length > MAX_CARACTERES) return { erro: 'longo' };
  if (toBytes(texto).length > MAX_BYTES) return { erro: 'longo' };
  return { texto };
}

export const refDaMensagem = (texto) => keccak256(toBytes(PREFIXO + texto));

/** Dados da transação: a chamada de pagar() com o texto colado no fim. */
export function dadosDaMensagem(texto, valor) {
  const chamada = encodeFunctionData({ abi: ABI_PAGAR, functionName: 'pagar', args: [ZERO, BigInt(valor), 10_000, 0, refDaMensagem(texto)] });
  return chamada + toHex(toBytes(texto)).slice(2);
}

/**
 * Tira o texto dos dados de uma transação (input). Devolve o texto se ele estiver lá,
 * for válido e bater com o ref do pagamento; senão { erro }.
 */
const REGRA_MENSAGEM = {
  // o "@<bloco>:" da frente não conta no limite; o resto segue as regras do texto
  limpar: (x) => { const a = separarAgenda(x); const r = limparTexto(a.texto); return r.erro ? r : { texto: comAgenda(r.texto, a.bloco) }; },
  ref: (x) => refDaMensagem(x),
};

/** regra: { limpar(texto) -> {texto}|{erro}, ref(texto) -> bytes32 } (mensagem por padrão; o apelido usa outra) */
export function textoDaTransacao(input, ref, regra = REGRA_MENSAGEM) {
  const bytes = hexToBytes(input);
  const direto = textoDireto(bytes, ref, regra);
  if (!direto.erro) return direto;
  // carteiras de "conta inteligente" (MetaMask Smart Account, Safe, ...) embrulham a chamada:
  // o pagar() com o texto fica no meio de outros dados. Procura lá dentro.
  const e = textoEmbrulhado(bytes, ref, regra);
  if (e?.texto) return e;
  // achou o pagar() no meio de um embrulho, mas sem texto válido depois dele
  if (e?.embrulhado) return { erro: 'sem-texto' };
  return direto;
}

function textoDireto(bytes, ref, regra) {
  if (bytes.length <= TAMANHO_CHAMADA) return { erro: 'sem-texto' };
  let bruto;
  try { bruto = new TextDecoder('utf-8', { fatal: true }).decode(bytes.slice(TAMANHO_CHAMADA)); } catch { return { erro: 'utf8' }; }
  const { texto, erro } = regra.limpar(bruto);
  if (erro) return { erro };
  if (texto !== bruto) return { erro: 'nao-normalizado' };
  if (regra.ref(texto).toLowerCase() !== String(ref).toLowerCase()) return { erro: 'ref' };
  return { texto };
}

const SELETOR = hexToBytes(encodeFunctionData({ abi: ABI_PAGAR, functionName: 'pagar', args: [ZERO, 0n, 0, 0, '0x' + '00'.repeat(32)] }).slice(0, 10));
const decodificar = new TextDecoder('utf-8', { fatal: true });

/**
 * Acha, em qualquer ponto dos dados, a chamada pagar(...) cujo último argumento é o ref do
 * pagamento, e o texto colado logo depois dela. O fim do texto não é conhecido (o embrulho
 * completa com zeros ou continua com outros dados), então testa cada tamanho possível e só
 * aceita o que bate exatamente com o ref — o ref amarra um único texto.
 */
const MAX_CHAMADAS = 8; // um pagamento de verdade traz a chamada uma vez; muitas repetições só serviriam para ocupar o servidor
function textoEmbrulhado(bytes, ref, regra) {
  const r = hexToBytes(String(ref));
  let embrulhado = false, chamadas = 0;
  for (let i = 0; i + TAMANHO_CHAMADA < bytes.length; i++) {
    if (bytes[i] !== SELETOR[0] || bytes[i + 1] !== SELETOR[1] || bytes[i + 2] !== SELETOR[2] || bytes[i + 3] !== SELETOR[3]) continue;
    const fimRef = i + TAMANHO_CHAMADA;
    if (!r.every((b, k) => bytes[fimRef - 32 + k] === b)) continue;
    if (i > 0) embrulhado = true;
    if (++chamadas > MAX_CHAMADAS) break;
    // o texto nunca tem o byte 0 (caractere de controle), então ele termina antes do primeiro 0
    let fim = fimRef;
    while (fim < bytes.length && bytes[fim] !== 0 && fim - fimRef < MAX_BYTES + 12) fim++; // + o "@<bloco>:" da frente
    for (let n = fim; n > fimRef; n--) {
      let bruto;
      try { bruto = decodificar.decode(bytes.slice(fimRef, n)); } catch { continue; }
      const { texto } = regra.limpar(bruto);
      if (texto && texto === bruto && regra.ref(texto).toLowerCase() === String(ref).toLowerCase()) return { texto };
    }
  }
  return embrulhado ? { embrulhado } : null;
}

/**
 * Mensagens que ficam esperando aprovação antes de aparecer no site (o pagamento vale igual):
 * link de site, e-mail, endereço de carteira e número longo (telefone, CPF, documento).
 * É o tipo mais comum de golpe e de exposição de pessoas. Devolve o motivo ou null.
 */
export function precisaRevisao(texto) {
  const t = String(texto).normalize('NFKC');
  if (/https?:|www\.|\b[\p{L}\p{N}-]+\s?(\.|\[\.\]|\(\.\)|\bdot\b)\s?(com|net|org|io|xyz|br|ru|me|app|co|gg|ly|to|info|biz|site|online|top|link|click|cc|tk|cn|uk|de|fun|live|shop|pro|vip|win|bet)\b|t\.me\//iu.test(t)) return 'link';
  if (/[\p{L}\p{N}._%+-]+\s?(@|\(at\)|\[at\])\s?[\p{L}\p{N}-]+\.[\p{L}]{2,}/iu.test(t)) return 'email';
  if (/0x[0-9a-f]{16,}/iu.test(t) || /\b(bc1|[13])[a-km-zA-HJ-NP-Z1-9]{25,}\b|\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/u.test(t)) return 'carteira';
  // 8 ou mais algarismos seguidos, mesmo separados por espaço, ponto, traço, barra ou parênteses
  // (datas como 07/12/2026 não contam)
  const semDatas = t.replace(/\b\d{1,2}[\/.-]\d{1,2}[\/.-](\d{4}|\d{2})\b/gu, ' ');
  for (const trecho of semDatas.match(/[\d(+][\d\s().\/+-]*\d/gu) || []) if (trecho.replace(/\D/g, '').length >= 8) return 'numero';
  return null;
}
