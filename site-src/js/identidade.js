// Carteira do navegador. Começou como a "identidade temporária" de quem minera sem carteira e virou
// uma carteira de verdade: a chave é criada aqui, fica só neste navegador e nunca vai para o servidor.
//
// O que fica guardado (localStorage):
//  - grao.identidade: a chave secreta, quando a carteira está sem senha (formato antigo, mantido);
//  - grao.carteira: { endereco, frase? (12 palavras), cifra? } — com senha, a chave e as palavras
//    ficam só dentro de `cifra` (AES-GCM com chave tirada da senha por PBKDF2), e grao.identidade some.
// Carteiras criadas aqui têm 12 palavras no padrão das outras carteiras (mesmo caminho da MetaMask):
// importando as palavras em qualquer carteira, aparece o mesmo endereço. Identidades antigas não
// têm palavras: a cópia de segurança delas é a própria chave secreta.
import { privateKeyToAccount, generateMnemonic, mnemonicToAccount, english } from 'viem/accounts';
import { toHex } from 'viem';

const CHAVE = 'grao.identidade';
const CARTEIRA = 'grao.carteira';
const CONTA = 'grao.conta';
const BACKUP = 'grao.carteira.copia'; // a pessoa confirmou que guardou a cópia (só um lembrete)

function ler(k) { try { return localStorage.getItem(k); } catch { return null; } }
function gravar(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); return true; } catch { return false; } }
function lerCarteira() { try { return JSON.parse(ler(CARTEIRA) || 'null'); } catch { return null; } }

let destrancada = null; // { pk, frase } depois de digitar a senha (só na memória desta aba)

function chaveSolta() {
  const pk = ler(CHAVE);
  return pk && /^0x[0-9a-fA-F]{64}$/.test(pk) ? pk : null;
}

/** Endereço da carteira deste navegador (mesmo trancada), ou null. */
export function enderecoLocal() {
  const pk = chaveSolta();
  if (pk) return privateKeyToAccount(pk).address;
  return lerCarteira()?.endereco || null;
}
export function temSenha() { return Boolean(!chaveSolta() && lerCarteira()?.cifra); }
export function estaTrancada() { return temSenha() && !destrancada; }
export function temFrase() { const c = lerCarteira(); return Boolean(c?.frase || c?.temFrase); }
export function copiaGuardada() { const e = enderecoLocal(); return Boolean(e && ler(BACKUP) === e); }
export function marcarCopiaGuardada() { gravar(BACKUP, enderecoLocal()); }

/** Conta para assinar (null se não existe ou está trancada). */
export function identidade() {
  const pk = chaveSolta() || destrancada?.pk;
  return pk ? privateKeyToAccount(pk) : null;
}

/** Usada pela mineração: devolve a carteira existente (mesmo trancada) ou cria uma com 12 palavras.
 *  Dá erro se o navegador não deixa guardar: minerar para uma chave que vai sumir perderia o GRAO. */
export function criarIdentidade() {
  const existente = identidade();
  if (existente) return existente;
  const end = enderecoLocal();
  if (end) return { address: end };
  return { address: criarCarteira() };
}

/** Carteira nova com 12 palavras. Não troca uma carteira que já existe. */
export function criarCarteira() {
  if (enderecoLocal()) throw new Error('já existe uma carteira neste navegador');
  const frase = generateMnemonic(english);
  const conta = mnemonicToAccount(frase);
  const pk = toHex(conta.getHdKey().privateKey);
  // grava e lê de volta: alguns navegadores aceitam a gravação e não guardam nada
  if (!gravar(CARTEIRA, JSON.stringify({ endereco: conta.address, frase })) || !gravar(CHAVE, pk) || ler(CHAVE) !== pk || lerCarteira()?.frase !== frase) {
    gravar(CHAVE, null); gravar(CARTEIRA, null);
    throw new Error('este navegador não deixa guardar dados (janela anônima?); a carteira não foi criada');
  }
  return conta.address;
}

/** Recupera pelas 12 palavras ou pela chave secreta (0x + 64). Não troca uma carteira que já existe. */
export function recuperarCarteira(texto) {
  if (enderecoLocal()) throw new Error('já existe uma carteira neste navegador');
  const t = String(texto || '').trim();
  if (/^(0x)?[0-9a-fA-F]{64}$/.test(t)) {
    const pk = t.startsWith('0x') ? t : '0x' + t;
    const end = privateKeyToAccount(pk).address;
    gravar(CHAVE, pk);
    gravar(CARTEIRA, JSON.stringify({ endereco: end }));
    gravar(BACKUP, end);
    return end;
  }
  const frase = t.toLowerCase().split(/\s+/).join(' ');
  const palavras = frase.split(' ');
  if (![12, 15, 18, 21, 24].includes(palavras.length) || palavras.some((p) => !english.includes(p))) {
    throw new Error('as palavras não conferem: confira se são 12 palavras em inglês, separadas por espaço, na ordem certa');
  }
  let conta;
  try { conta = mnemonicToAccount(frase); } catch { throw new Error('as palavras não conferem: confira a ordem e a grafia'); }
  gravar(CHAVE, toHex(conta.getHdKey().privateKey));
  gravar(CARTEIRA, JSON.stringify({ endereco: conta.address, frase }));
  gravar(BACKUP, conta.address);
  return conta.address;
}

/** O que a pessoa precisa guardar: as 12 palavras, ou a chave secreta se a carteira não tem palavras. */
export function copiaDeSeguranca() {
  if (estaTrancada()) throw new Error('digite a senha da carteira primeiro');
  const c = lerCarteira();
  const frase = destrancada?.frase || c?.frase || null;
  const pk = chaveSolta() || destrancada?.pk;
  return frase ? { tipo: 'frase', texto: frase } : { tipo: 'chave', texto: pk };
}

// ---- senha (opcional): tranca a chave neste navegador
const enc = new TextEncoder();
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const deB64 = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
async function chaveDaSenha(senha, sal) {
  const base = await crypto.subtle.importKey('raw', enc.encode(senha), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: sal, iterations: 310_000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function definirSenha(senha) {
  if (!senha || senha.length < 6) throw new Error('a senha precisa de pelo menos 6 caracteres');
  if (estaTrancada()) throw new Error('digite a senha atual primeiro');
  const pk = chaveSolta() || destrancada?.pk;
  if (!pk) throw new Error('não há carteira neste navegador');
  const c = lerCarteira() || {};
  const endereco = privateKeyToAccount(pk).address;
  const frase = c.frase || destrancada?.frase || null;
  const sal = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const dados = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await chaveDaSenha(senha, sal), enc.encode(JSON.stringify({ pk, frase }))));
  const nova = { endereco, temFrase: Boolean(frase), cifra: { sal: b64(sal), iv: b64(iv), dados: b64(dados) } };
  if (!gravar(CARTEIRA, JSON.stringify(nova))) throw new Error('o navegador não deixou gravar');
  gravar(CHAVE, null);
  destrancada = { pk, frase };
}

export async function destrancar(senha) {
  const c = lerCarteira();
  if (!c?.cifra) return true;
  try {
    const chave = await chaveDaSenha(senha, deB64(c.cifra.sal));
    const txt = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64(c.cifra.iv) }, chave, deB64(c.cifra.dados)));
    destrancada = JSON.parse(txt);
    return true;
  } catch { throw new Error('senha errada'); }
}

export function tirarSenha() {
  if (estaTrancada()) throw new Error('digite a senha primeiro');
  if (!destrancada) return;
  gravar(CHAVE, destrancada.pk);
  gravar(CARTEIRA, JSON.stringify({ endereco: privateKeyToAccount(destrancada.pk).address, ...(destrancada.frase ? { frase: destrancada.frase } : {}) }));
}

/** Apaga a carteira deste navegador (só depois de a pessoa confirmar que guardou a cópia). */
export function esquecerCarteira() {
  const end = enderecoLocal();
  gravar(CHAVE, null); gravar(CARTEIRA, null); gravar(BACKUP, null);
  if (end && ler(CONTA)?.toLowerCase() === end.toLowerCase()) gravar(CONTA, null);
  destrancada = null;
}

export function contaSalva() { return ler(CONTA); }
export function salvarConta(c) { gravar(CONTA, c); }
export function ehIdentidadeLocal(c) {
  const e = enderecoLocal();
  return Boolean(e && c && e.toLowerCase() === c.toLowerCase());
}
/** Assina o vínculo nº `ordem` (o servidor só aceita o número seguinte ao último: auditoria M5). */
export async function assinarVinculo(conta, destino, ordem) {
  const i = identidade();
  if (!i) throw new Error(estaTrancada() ? 'a carteira deste navegador está trancada: digite a senha' : 'a identidade deste navegador não é a dessa conta');
  if (i.address.toLowerCase() !== conta.toLowerCase()) throw new Error('a identidade deste navegador não é a dessa conta');
  return i.signMessage({ message: `Grão: enviar o GRAO minerado por ${conta.toLowerCase()} para ${destino.toLowerCase()} (vínculo nº ${ordem})` });
}

/** Assina ligar/desligar o saque automático (só se a conta é a deste navegador). */
export async function assinarSaqueAuto(conta, ligar, quando) {
  const i = identidade();
  if (!i || i.address.toLowerCase() !== conta.toLowerCase()) return null;
  return i.signMessage({ message: `Grão: ${ligar ? 'ligar' : 'desligar'} o saque automático de ${conta.toLowerCase()} (pedido ${quando})` });
}

// ---- assinaturas do envio sem taxa (o servidor confere as duas e paga a taxa)
const tiposPermit = { Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] };
export async function assinarEnvio({ contrato, chainId, pagador, para, valor, nonce, prazo }) {
  const i = identidade();
  if (!i) throw new Error('a carteira deste navegador está trancada: digite a senha');
  const de = i.address.toLowerCase();
  const autorizar = (value, numero, ate) => i.signTypedData({
    domain: { name: 'Grão', version: '1', chainId, verifyingContract: contrato },
    types: tiposPermit, primaryType: 'Permit',
    message: { owner: de, spender: pagador, value, nonce: numero, deadline: BigInt(ate) },
  });
  const permit = await autorizar(BigInt(valor), BigInt(nonce), prazo);
  // se o envio falhar depois da autorização, esta segunda (de valor zero) desfaz a primeira
  const prazoCancela = Number(prazo) + 23 * 3600;
  const cancela = { prazo: String(prazoCancela), permit: await autorizar(0n, BigInt(nonce) + 1n, prazoCancela) };
  const assinatura = await i.signMessage({ message: `Grão: enviar ${valor} (wei) de GRAO de ${de} para ${para.toLowerCase()} (vale até ${prazo})` });
  return { de, para: para.toLowerCase(), valor: String(valor), prazo: String(prazo), permit, assinatura, cancela };
}
