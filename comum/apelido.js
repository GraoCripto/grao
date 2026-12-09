// Apelido no ranking: quem queima GRAO troca o próprio endereço por um nome no site.
//
// Mesmo jeito da mensagem no bloco (ver mensagem.js), com outro código:
//   pagar(recebedor = 0x0, valor, queimaBps = 10000, mineradoresBps = 0, ref = keccak256("GRAO-NOME:" + nome))
//   com o nome (UTF-8) colado no fim dos dados da transação.
// O nome vale para o endereço que pagou. Pagar de novo troca o nome. Nomes são únicos
// (sem diferença de maiúscula, acento, espaço, ponto, traço ou sublinhado).
import { keccak256, toBytes, toHex, encodeFunctionData } from 'viem';
import { ABI_PAGAR, textoDaTransacao } from './mensagem.js';

export const PREFIXO_NOME = 'GRAO-NOME:';
export const MIN_NOME = 3;
export const MAX_NOME = 20;
const ZERO = '0x0000000000000000000000000000000000000000';

// palavras que confundiriam com o projeto ou com quem cuida dele
const RESERVADAS = ['criador', 'creator', 'admin', 'moderador', 'moderator', 'oficial', 'official', 'suporte', 'support', 'fundador', 'founder'];

/** Forma usada para comparar nomes: sem acento, minúsculo, só letras e números. */
export const chaveDoNome = (nome) => String(nome).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[\s._-]/gu, '');

/**
 * Limpa e confere o nome. Devolve { texto } ou { erro } (código; o site traduz).
 * Pode: letras de qualquer língua, números, espaço, . _ - e emoji. De 3 a 20 caracteres.
 */
export function limparNome(bruto) {
  const texto = String(bruto ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (!texto) return { erro: 'vazio' };
  const n = [...texto].length;
  if (n < MIN_NOME) return { erro: 'curto' };
  if (n > MAX_NOME) return { erro: 'longo' };
  if (!/^(?:[\p{L}\p{M}\p{N} ._-]|\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️)+$/u.test(texto)) return { erro: 'caractere' };
  if (/[#*]/u.test(texto) || /\p{Cc}/u.test(texto)) return { erro: 'caractere' };
  const chave = chaveDoNome(texto);
  if (chave.replace(/\P{L}/gu, '').length + chave.replace(/\P{N}/gu, '').length < 2) return { erro: 'curto' };
  if (/^0x[0-9a-f]{3,}/.test(chave)) return { erro: 'parece-endereco' };
  if (RESERVADAS.some((r) => chave.includes(r))) return { erro: 'reservado' };
  return { texto };
}

export const refDoNome = (nome) => keccak256(toBytes(PREFIXO_NOME + nome));

/** Dados da transação: a chamada de pagar() com o nome colado no fim. */
export function dadosDoNome(nome, valor) {
  const chamada = encodeFunctionData({ abi: ABI_PAGAR, functionName: 'pagar', args: [ZERO, BigInt(valor), 10_000, 0, refDoNome(nome)] });
  return chamada + toHex(toBytes(nome)).slice(2);
}

const REGRA_NOME = { limpar: limparNome, ref: refDoNome };
/** Tira o nome dos dados de uma transação (também quando a carteira embrulha a chamada). */
export const nomeDaTransacao = (input, ref) => textoDaTransacao(input, ref, REGRA_NOME);
