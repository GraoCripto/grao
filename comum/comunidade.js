// Comunidade (fórum do site): regras dos textos, usadas pelo servidor e pela página.
import { precisaRevisao } from './mensagem.js';

export const SECOES = ['duvidas', 'mineracao', 'ideias', 'avisos'];
export const TITULO_MIN = 5;
export const TITULO_MAX = 100;
export const TEXTO_MIN = 2;
export const TEXTO_MAX = 2000;

/** Mensagem que a carteira assina para entrar. Só prova que a pessoa é dona dela: não move nada. */
export const mensagemEntrar = (conta, quando) => `Grão: entrar na Comunidade com ${conta.toLowerCase()} (pedido ${quando})`;

// caracteres de controle e invisíveis (o "junta emoji" U+200D é permitido)
const PROIBIDOS = /[\p{Cc}\p{Co}\p{Cs}]|(?!\u200D)\p{Cf}/u;

/** Título numa linha só. Devolve { texto } ou { erro }. */
export function limparTitulo(bruto) {
  const texto = String(bruto ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (PROIBIDOS.test(texto)) return { erro: 'caractere' };
  const n = [...texto].length;
  if (n < TITULO_MIN) return { erro: 'titulo-curto' };
  if (n > TITULO_MAX) return { erro: 'titulo-longo' };
  return { texto };
}

/** Texto com quebras de linha (no máximo uma linha em branco seguida). Devolve { texto } ou { erro }. */
export function limparCorpo(bruto) {
  const texto = String(bruto ?? '').normalize('NFC').replace(/\r\n?/g, '\n').replace(/[^\S\n]+/gu, ' ')
    .replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (PROIBIDOS.test(texto.replace(/\n/g, ''))) return { erro: 'caractere' };
  const n = [...texto].length;
  if (n < TEXTO_MIN) return { erro: 'texto-curto' };
  if (n > TEXTO_MAX) return { erro: 'texto-longo' };
  return { texto };
}

// endereços do próprio projeto podem aparecer sem aprovação
const DO_PROJETO = /(https?:\/\/)?(www\.)?(graocripto\.com\.br|github\.com\/GraoCripto\/grao)(?![\w-]|\.\w|@|:)([/?#][^\s]*)?/giu;
// assuntos típicos de golpe em grupo de cripto
const GOLPE = /\b(seed|mnemonic|12 palavras|doze palavras|12 words|twelve words|palavras de seguran[çc]a|frase (secreta|de recupera[çc][ãa]o|semente)|(secret|recovery) phrase|chave (privada|secreta)|(private|secret) key|airdrop|giveaway|sorteio|whats ?app|zap|telegram|discord|(dm|pm|message|contact) me|me (chama|chame|contata|contate)|me chamem|chama(r)? no (privado|pv|inbox)|suporte (oficial|t[ée]cnico)|(official|customer|technical) support|valid(ar|ate) (a |sua |your )?(carteira|wallet)|(dobr|duplic)(o|a|amos) (seu|sua)|double your|lucro garantido|guaranteed (profit|return)s?)\b/iu;

/** Motivo para esperar aprovação (link, carteira, número, e-mail, golpe) ou null. */
export function precisaRevisaoComunidade(texto) {
  const t = String(texto).normalize('NFKC').replace(DO_PROJETO, ' ');
  return precisaRevisao(t) || (GOLPE.test(t) ? 'golpe' : null);
}
