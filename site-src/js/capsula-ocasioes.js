// Ocasiões prontas da Cápsula: cada uma traz o papel e um começo de carta para completar. A data só vem
// pronta quando o nome da ocasião já diz qual é; nas outras, a pessoa escolhe.
import { t } from './util.js';
const mais = (dias) => (_, diaMais) => diaMais(dias);
export const OCASIOES = {
  ano: {
    dia: (ano) => `${ano + 1}-12-31`, papel: 'noite', letra: 'simples', cor: 'dourado',
    texto: t('Escrevo na virada do ano, para você abrir na próxima.\n\nO que marcou este ano:\n\nO que eu espero do ano que começa:\n\nQuando você abrir esta carta, me conte: ', 'I am writing at the turn of the year, for you to open at the next one.\n\nWhat marked this year:\n\nWhat I hope for the year ahead:\n\nWhen you open this letter, tell me: '),
  },
  aniversario: {
    dica: t('Escolha em "Abre em" o dia do aniversário.', 'Choose the birthday in "Opens on".'),
    dia: null, papel: 'classico', letra: 'mao', cor: 'vermelho',
    texto: t('Feliz aniversário!\n\nQuando escrevi esta carta, você \n\nO que eu mais gosto em você: \n\nPara o ano que começa hoje, eu desejo ', 'Happy birthday!\n\nWhen I wrote this letter, you \n\nWhat I like most about you: \n\nFor the year that starts today, I wish you '),
  },
  filho: {
    dica: t('Escolha em "Abre em" o dia em que a carta vai abrir, até 5 anos.', 'Choose in "Opens on" the day the letter opens, up to 5 years.'),
    dia: null, papel: 'antigo', letra: 'mao', cor: 'azul',
    texto: t('Hoje você ainda é criança, e eu quero guardar este momento.\n\nO que você anda aprontando: \n\nA coisa mais engraçada que você disse: \n\nO que eu quero que você nunca esqueça: ', 'Today you are still a child, and I want to keep this moment.\n\nWhat you are up to these days: \n\nThe funniest thing you have said: \n\nWhat I want you to never forget: '),
  },
  paquera: {
    dica: t('Quer fazer mistério? Deixe o "De" em branco. Em "Abre em", pode ser hoje mesmo.', 'Want to keep it a mystery? Leave "From" blank. "Opens on" can be today.'),
    dia: null, papel: 'flores', letra: 'mao', cor: 'vermelho',
    texto: t('Oi! Faz tempo que eu quero te dizer uma coisa.\n\nEu reparei em você quando \n\nO que eu mais gosto no seu jeito: \n\nEu estou a fim de você. Se você também quiser, a gente podia ', 'Hi! There is something I have been wanting to tell you.\n\nI first noticed you when \n\nWhat I like most about the way you are: \n\nI like you. If you feel the same, we could '),
  },
  amor: {
    dica: t('Escolha em "Abre em" o dia em que a carta vai abrir. Pode ser hoje.', 'Choose in "Opens on" the day the letter opens. It can be today.'),
    dia: null, papel: 'flores', letra: 'mao', cor: 'vermelho',
    texto: t('Meu amor,\n\nhoje a gente \n\nUm momento nosso que eu não quero esquecer: \n\nDaqui a um ano, eu espero que a gente ', 'My love,\n\ntoday we \n\nA moment of ours I do not want to forget: \n\nA year from now, I hope we '),
  },
  mim: {
    dia: mais(365), papel: 'classico', letra: 'maquina', cor: 'verde', para: t('mim', 'me'),
    texto: t('Oi, eu do futuro.\n\nHoje a minha vida está assim: \n\nO que me preocupa agora: \n\nEspero que você já tenha conseguido ', 'Hi, future me.\n\nMy life right now looks like this: \n\nWhat worries me now: \n\nI hope you have already managed to '),
  },
};
const limpo = (s) => s.replace(/\s+/g, ' ').trim();
const modelos = new Set(Object.values(OCASIOES).map((o) => limpo(o.texto)));
export const ehModelo = (texto) => modelos.has(limpo(texto));
