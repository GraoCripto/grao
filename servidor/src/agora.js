// Quem está minerando agora e a que velocidade.
//
// Só com o minuto aberto, os dois números zeravam a cada virada: ninguém mandou trabalho ainda no
// segundo 1. Por isso entra também o minuto anterior: "agora" é quem trabalhou neste minuto ou no
// que acabou de fechar, e a velocidade é a média desse tempo.

/**
 * @param aberto    Map(conta → { peso }) do minuto aberto, ou undefined
 * @param anterior  [{ conta, peso }] do minuto anterior (vazio se ninguém minerou)
 * @param decorrido segundos já passados do minuto aberto
 */
export function atividade({ aberto, anterior = [], decorrido, dificMin }) {
  const contas = new Set();
  let peso = 0;
  for (const [conta, r] of aberto || []) { contas.add(conta); peso += r.peso; }
  for (const r of anterior) { contas.add(r.conta); peso += r.peso; }
  return { mineradores: contas.size, hashrate: Math.round((peso * 2 ** dificMin) / (60 + Math.max(0, Math.min(60, decorrido)))) };
}
