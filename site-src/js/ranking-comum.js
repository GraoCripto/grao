// Peças usadas pela Transparência e pelo Ranking.
import { t } from './util.js';

/** "12 min", "3 h", "2 dias" desde um instante (segundos). */
export function haQuanto(seg) {
  const m = Math.max(1, Math.round((Date.now() / 1000 - seg) / 60));
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h`;
  const d = Math.round(h / 24);
  return t(`${d} dias`, `${d} days`);
}

// ---------- medalhas (só por diversão: não mudam nada na divisão) ----------
export const MEDALHAS = [
  { icone: '🌱', nome: t('Pioneiro', 'Pioneer'), dica: t('Minerou já no primeiro dia de blocos (até o bloco 1.440)', 'Mined in the first day of blocks (up to block 1,440)'), tem: (r) => r.primeiroBloco && r.primeiroBloco <= 1440 },
  { icone: '⛏', nome: t('10 mil blocos', '10k blocks'), dica: t('Ajudou a fechar 10.000 blocos', 'Helped close 10,000 blocks'), tem: (r) => r.blocos >= 10000, grupo: 'b' },
  { icone: '⛏', nome: t('1.000 blocos', '1,000 blocks'), dica: t('Ajudou a fechar 1.000 blocos', 'Helped close 1,000 blocks'), tem: (r) => r.blocos >= 1000, grupo: 'b' },
  { icone: '⛏', nome: t('100 blocos', '100 blocks'), dica: t('Ajudou a fechar 100 blocos', 'Helped close 100 blocks'), tem: (r) => r.blocos >= 100, grupo: 'b' },
  { icone: '📅', nome: t('30 dias', '30 days'), dica: t('Minerou em 30 dias diferentes', 'Mined on 30 different days'), tem: (r) => r.dias >= 30, grupo: 'd' },
  { icone: '📅', nome: t('7 dias', '7 days'), dica: t('Minerou em 7 dias diferentes', 'Mined on 7 different days'), tem: (r) => r.dias >= 7, grupo: 'd' },
];
/** As medalhas de uma conta (de cada grupo, só a maior). */
export function medalhas(r) {
  const vistos = new Set();
  return MEDALHAS.filter((m) => {
    if (!m.tem(r) || (m.grupo && vistos.has(m.grupo))) return false;
    if (m.grupo) vistos.add(m.grupo);
    return true;
  });
}
