// Depois da troca para o contrato v4 (fila): abre as páginas do site real e confere que tudo aponta para o
// contrato novo, sem erro de página. Só leitura: não minera e não manda transação.
//   SITE=https://graocripto.com.br node testes/producao-v4.mjs   (imagem do Playwright)
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const SITE = process.env.SITE || 'https://graocripto.com.br';
const NOVO = '0x6c926f07d7f058ba22cc2b2b5ba8632f4b698ade';
const e = await fetch(SITE + '/api/estado').then((r) => r.json());
assert.equal(e.contrato, NOVO, 'api/estado com outro contrato: ' + e.contrato);
assert.equal(e.inicio, 1796526000); assert.equal(e.chainId, 8453);
console.log('ok   api/estado: contrato novo, início 06/12 00:00, Base');
const b = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
const pg = await (await b.newContext({ timezoneId: 'America/Sao_Paulo', locale: 'pt-BR' })).newPage();
const erros = []; pg.on('pageerror', (x) => erros.push(pg.url() + ': ' + x.message));
for (const p of ['/', '/minerar', '/carteira', '/transparencia', '/blocos', '/como-funciona', '/limitacoes', '/perguntas', '/saque-emergencia']) {
  const r = await pg.goto(SITE + p, { waitUntil: 'networkidle' });
  assert.equal(r.status(), 200, p);
  const t = await pg.innerText('body');
  assert.ok(!/0xcc7dccda|0x11e22c88/i.test(t), p + ' ainda mostra um contrato antigo'); assert.ok(!/(espera|depois de|por) 24 horas|Abertura adiada/i.test(t), p + ' ainda fala em 24 horas ou abertura adiada');
  const pedaco = t.split('\n').find((l) => /começa|ainda não|0x6c92|500 blocos|12 horas|Nenhum registro/i.test(l)) || '';
  console.log('ok  ', p, pedaco ? '→ ' + pedaco.trim().slice(0, 150) : '');
}
await pg.goto(SITE + '/conferir'); await pg.click('#k-conferir');
await pg.waitForFunction(() => !document.getElementById('k-resultado').classList.contains('oculto') || /Não deu/.test(document.getElementById('k-progresso').textContent), null, { timeout: 180_000 });
console.log('ok   /conferir →', ((await pg.textContent('#k-veredito').catch(() => '')) || await pg.textContent('#k-progresso')).replace(/\s+/g, ' ').slice(0, 200));
const rod = await pg.innerText('footer').catch(() => '');
console.log('     rodapé:', rod.replace(/\s+/g, ' ').slice(0, 160));
assert.deepEqual(erros, [], erros.join(' | '));
console.log('\nsem erro de página ✓');
await b.close();
