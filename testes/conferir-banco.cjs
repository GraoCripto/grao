// Mostra a distribuição do reciclado e os blocos com os minutos em que a moeda "dormiu".
const db = require('/w/servidor/node_modules/better-sqlite3')('/w/servidor/dados/grao.db', { readonly: true });
for (const r of db.prepare("SELECT conta, reciclado FROM contas WHERE reciclado != '0'").all()) {
  console.log('recebeu do reciclado:', r.conta, Number(BigInt(r.reciclado) / 10n ** 14n) / 1e4, 'GRAO');
}
console.log('reciclado já distribuído:', Number(BigInt(db.prepare("SELECT valor FROM estado WHERE chave = 'reciclado_distribuido'").get()?.valor || 0) / 10n ** 14n) / 1e4, 'GRAO');
const b = db.prepare('SELECT numero, minuto FROM blocos ORDER BY numero').all();
let s = '';
for (let i = 0; i < b.length; i++) {
  const pulo = i ? b[i].minuto - b[i - 1].minuto - 1 : 0;
  s += (pulo ? ` [${pulo} min dormindo]` : '') + ` #${b[i].numero}`;
}
console.log('blocos:' + s);
