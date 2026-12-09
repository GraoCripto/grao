// Identidade criada no navegador para quem começa sem carteira.
// A chave fica só neste navegador; serve para assinar o pedido de "ligar a uma carteira".
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const CHAVE = 'grao.identidade';
const CONTA = 'grao.conta';

function ler(k) { try { return localStorage.getItem(k); } catch { return null; } }
function gravar(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); return true; } catch { return false; } }

export function identidade() {
  const pk = ler(CHAVE);
  return pk ? privateKeyToAccount(pk) : null;
}
export function criarIdentidade() {
  const existente = identidade();
  if (existente) return existente;
  const pk = generatePrivateKey();
  gravar(CHAVE, pk);
  return privateKeyToAccount(pk);
}
export function contaSalva() { return ler(CONTA); }
export function salvarConta(c) { gravar(CONTA, c); }
export function ehIdentidadeLocal(c) {
  const i = identidade();
  return Boolean(i && c && i.address.toLowerCase() === c.toLowerCase());
}
/** Assina o vínculo nº `ordem` (o servidor só aceita o número seguinte ao último: auditoria M5). */
export async function assinarVinculo(conta, destino, ordem) {
  const i = identidade();
  if (!i || i.address.toLowerCase() !== conta.toLowerCase()) throw new Error('a identidade deste navegador não é a dessa conta');
  return i.signMessage({ message: `Grão: enviar o GRAO minerado por ${conta.toLowerCase()} para ${destino.toLowerCase()} (vínculo nº ${ordem})` });
}
