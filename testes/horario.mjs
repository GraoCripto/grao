import assert from 'node:assert/strict';
import { horaDeRegistrar as h } from '../servidor/src/horario.js';
const t = (s) => Date.parse(`2026-12-13T${s}-03:00`) / 1000;
const casos = [
  ['antes das 9h não sai', h(t('08:04:23'), t('08:59:59'), 60), false], ['às 9h em ponto sai', h(t('08:04:23'), t('09:00:00'), 60), true],
  ['não sai duas vezes na mesma hora', h(t('09:00:20'), t('09:59:59'), 60), false], ['às 10h sai de novo', h(t('09:00:40'), t('10:00:05'), 60), true],
  ['servidor parado 3 horas: sai um só', h(t('09:00:40'), t('12:20:00'), 60) && !h(t('12:20:10'), t('12:59:00'), 60), true],
  ['cancelado na rede (última = 0): sai no ciclo seguinte', h(0, t('09:10:00'), 60), true], ['intervalo enorme dos testes: nunca', h(0, t('09:00:00'), 99999999), false],
];
for (const [n, a, b] of casos) { assert.equal(a, b, n); console.log('ok  ', n); }
// um dia inteiro, conferindo a cada 30 s como o servidor: 24 registros, todos no primeiro minuto da hora
let u = t("00:00:10"), n = 0; const fim = u + 86400 + 60; for (let x = u; x < fim; x += 30) if (h(u, x, 60)) { assert.ok(x % 3600 < 60); u = x + 10; n++; }
assert.equal(n, 24); console.log('ok   um dia: 24 registros, sem escorregar');
