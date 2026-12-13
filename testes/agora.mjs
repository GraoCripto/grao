// "Minerando agora" não pode zerar na virada do minuto, nem contar a mesma conta duas vezes.
import assert from 'node:assert/strict';
import { atividade } from '../servidor/src/agora.js';
const mapa = (o) => new Map(Object.entries(o).map(([c, peso]) => [c, { peso }]));
const ant = [{ conta: 'a', peso: 600 }, { conta: 'b', peso: 600 }];
const casos = [
  ['virada do minuto, ninguém mandou nada ainda', { aberto: undefined, anterior: ant, decorrido: 0 }, 2, 20],
  ['a mesma conta nos dois minutos conta uma vez', { aberto: mapa({ a: 600 }), anterior: ant, decorrido: 60 }, 2, 15],
  ['conta nova neste minuto entra na hora', { aberto: mapa({ c: 0 }), anterior: ant, decorrido: 0 }, 3, 20],
  ['quem parou há dois minutos não conta', { aberto: undefined, anterior: [], decorrido: 30 }, 0, 0],
  ['primeiro minuto da rede', { aberto: mapa({ a: 900 }), anterior: [], decorrido: 30 }, 1, 10],
];
for (const [nome, x, mineradores, hashrate] of casos) {
  assert.deepEqual(atividade({ ...x, dificMin: 0 }), { mineradores, hashrate }, nome);
  console.log('ok', nome);
}
