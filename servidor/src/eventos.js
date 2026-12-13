// Leitura de eventos da blockchain numa RPC pública.
//
// A RPC pública é um conjunto de servidores: um pode responder o número do bloco mais novo e outro,
// um pouco atrasado, receber a consulta seguinte e recusá-la ("block range extends beyond current
// head block"). Ela recusa em vez de devolver vazio, então nada se perde; mas a leitura parava ali.
// Por isso: uma folga até o bloco mais novo e, se mesmo assim pegar um servidor atrasado, nova tentativa.
import { config } from './config.js';

/** Blocos deixados de fora no fim, que ainda podem mudar ou não ter chegado a todos os servidores. */
export const FOLGA = BigInt(config.folgaEventos);

const TENTATIVAS = 3;
const ESPERA_MS = 1000;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

const textoDoErro = (e) => [e?.shortMessage, e?.details, e?.cause?.message, e?.message].filter(Boolean).join(' ');

/** A consulta foi recusada só porque o servidor da RPC ainda não tem o bloco pedido? */
export const servidorAtrasado = (e) => /beyond current head/i.test(textoDoErro(e));

/** Mensagem curta para o registro, com o motivo que a RPC deu (a do viem sozinha não diz qual foi). */
export const motivo = (e) => [...new Set([e?.shortMessage || e?.message, e?.details].filter(Boolean))].join(' | ').replace(/\s+/g, ' ').slice(0, 300);

/** getLogs que espera e tenta de novo quando cai num servidor atrasado. Qualquer outro erro sobe na hora. */
export async function lerEventos(leitor, consulta, { espera = ESPERA_MS } = {}) {
  for (let n = 1; ; n++) {
    try {
      return await leitor.getLogs(consulta);
    } catch (e) {
      if (n >= TENTATIVAS || !servidorAtrasado(e)) throw e;
      await dormir(espera);
    }
  }
}
