// Configuração por variáveis de ambiente (arquivo .env carregado pelo processo que sobe o servidor).
const env = process.env;

function obrigatorio(nome) {
  const v = env[nome];
  if (!v) throw new Error(`variável ${nome} não definida`);
  return v;
}

export const config = {
  porta: Number(env.PORTA || 3040),
  host: env.HOST || '127.0.0.1',
  banco: env.BANCO || './dados/grao.db',
  segredo: obrigatorio('SEGREDO'), // semente dos desafios; nunca publicar
  inicio: Number(obrigatorio('INICIO')), // unix (s), igual ao `inicio` do contrato
  dificMin: Number(env.DIFIC_MIN || 16), // bits mínimos de uma share
  // minuto em que começa a queda rápida da dificuldade (comum/trabalho.js). Sem a variável: regra antiga.
  // Escolher sempre um minuto no futuro e não mudar depois: a conferência refaz todos os blocos com ele.
  quedaDesde: env.DIFIC_QUEDA_DESDE ? Number(env.DIFIC_QUEDA_DESDE) : null,
  graca: Number(env.GRACA_S || 10), // segundos para aceitar shares do minuto que acabou
  rpc: env.RPC_URL || '',
  // a RPC pública oficial da Base (mainnet.base.org) recusa eth_getLogs; os eventos vêm de outra RPC
  rpcEventos: env.RPC_EVENTOS || env.RPC_URL || '',
  contrato: (env.CONTRATO || '').toLowerCase(),
  chavePublicador: env.CHAVE_PUBLICADOR || '',
  chainId: Number(env.CHAIN_ID || 8453),
  publicarACadaMin: Number(env.PUBLICAR_A_CADA_MIN || 1440),
  // blocos da rede até o registro contar como feito: na Base sai um bloco a cada 0,2 s, então 30 = 6 s
  confirmacoes: Number(env.CONFIRMACOES || (Number(env.CHAIN_ID || 8453) === 8453 ? 30 : 3)),
  // blocos que a leitura de eventos deixa de fora no fim: na Base sai um bloco a cada 0,2 s, então 50 = 10 s
  folgaEventos: Number(env.FOLGA_EVENTOS || (Number(env.CHAIN_ID || 8453) === 8453 ? 50 : 5)),
  reciboTimeoutS: Number(env.RECIBO_TIMEOUT_S || 300), // depois disso a publicação fica pendente
  esperaPendenteS: Number(env.ESPERA_PENDENTE_S || 900), // pendente sem sinal na rede por tanto tempo é descartada
  // cópia fora do servidor ANTES do envio (propostas.js): segundos esperando a confirmação de quem copia.
  // 0 = desligado. Se a cópia falhar por `copiaDesisteS` seguidos, o registro sai mesmo assim, com aviso.
  copiaAntesS: Number(env.COPIA_ANTES_S || 0),
  copiaDesisteS: Number(env.COPIA_DESISTE_S || 3600),
  desdeBloco: BigInt(env.DESDE_BLOCO || 0), // bloco da rede onde o contrato nasceu (para ler eventos)
  criador: (env.CRIADOR || '').toLowerCase(), // endereço do criador, mostrado na transparência
  siteDir: env.SITE_DIR || '', // em produção o nginx serve o site; localmente o próprio servidor serve
  limitePorMinuto: Number(env.LIMITE_POR_MINUTO || 120), // pedidos por IP por minuto
};
if (config.quedaDesde !== null && !Number.isInteger(config.quedaDesde)) throw new Error('DIFIC_QUEDA_DESDE precisa ser um número inteiro de minuto');
