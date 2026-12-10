// Curva de emissão do GRAO, igual à do contrato (com margem a favor de emitir menos).
// Total até o bloco n = MAXIMO * (1 - 2^(-n / MEIA_VIDA)).
// O contrato é a autoridade final: o servidor confere com emissaoAte() on-chain antes de publicar.

export const WEI = 10n ** 18n;
export const MAXIMO = 10_000_000_000n * WEI;
export const MEIA_VIDA = 1_051_200;
// margem: 0,01 GRAO a menos no acumulado, muito acima do erro do ponto flutuante (~0,000003 GRAO)
const MARGEM = 10n ** 16n;

/** Total de GRAO (em wei) que pode existir depois de n blocos. */
export function emissaoAte(n) {
  if (n <= 0) return 0n;
  const resto = Math.pow(2, -n / MEIA_VIDA); // 0..1
  // MAXIMO * resto, arredondado para cima (= emitir menos)
  const restoWei = BigInt(Math.ceil(resto * 1e18)) * 10n ** 10n;
  const v = MAXIMO - restoWei - MARGEM;
  return v > 0n ? v : 0n;
}

/** Recompensa do bloco n (o primeiro é o 1). */
export function recompensaDoBloco(n) {
  if (n <= 0) return 0n;
  const r = emissaoAte(n) - emissaoAte(n - 1);
  return r > 0n ? r : 0n;
}

/** Formata wei como GRAO com até `casas` decimais, no padrão brasileiro. */
export function formatarGrao(wei, casas = 4) {
  const v = BigInt(wei);
  const neg = v < 0n;
  const a = neg ? -v : v;
  const inteiro = a / WEI;
  const frac = a % WEI;
  // separador de milhar sem regex: a regex anterior levava tempo quadrático num número muito longo
  // (um valor de 200 mil dígitos travava o minerador por meio minuto ou mais, Ctrl+C incluído)
  const d = inteiro.toString();
  let s = d.slice(0, d.length % 3 || 3);
  for (let i = s.length; i < d.length; i += 3) s += '.' + d.slice(i, i + 3);
  if (casas > 0) {
    const f = frac.toString().padStart(18, '0').slice(0, casas).replace(/0+$/, '');
    if (f) s += ',' + f;
  }
  return (neg ? '-' : '') + s;
}
