// Tela do gráfico de preço da pool (página Trocar), com respostas de /api/pool inventadas.
// Um servidor mínimo entrega o site montado (site/), /api/estado e /api/pool. Sem carteira e sem rede:
// a leitura pública do preço vai para um endereço que não responde.
//   docker run --rm --shm-size=1g -v /root/grao:/w -w /w/testes mcr.microsoft.com/playwright:v1.62.1-jammy node grafico-pool-tela.mjs
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const PORTA = 3098;
const SITE = path.resolve('../site');
const FOTOS = process.env.FOTOS || '/tmp';
const GRAO = '0x6c926f07d7f058ba22cc2b2b5ba8632f4b698ade';
const POOL_ID = '0x7de40e4ebc92871c06aa31096de03c1a452efd7b8a6998cef58608dd7fe6b3fc';
const E18 = 10n ** 18n;

// o que a pool tem de verdade hoje: criação + 1 venda
const real = {
  poolId: POOL_ID,
  inicio: { quando: 1796584922, graoPorEth: 81996646.31 },
  trocas: [{ tx: '0xb0de5775a25e6e9ae4f710510e2aaabeb5679c496d04a6927fdfdafb715e896f', quando: 1797690296, tipo: 'venda', grao: (100000n * E18).toString(), eth: '393257683140135', graoPorEth: 766060753.48 }],
  agora: { quando: 1798212000, graoPorEth: 766060753.48 },
  ethUsd: 1568.84, usdBrl: 5.6779, naPool: 676767,
};
// muitas trocas inventadas, preço subindo e descendo
const muitas = structuredClone(real);
let p = 766060753.48, q = 1797690296;
for (let i = 0; i < 40; i++) {
  q += 3 * 3600 + i * 97;
  const compra = i % 3 !== 0;
  p *= compra ? 0.93 : 1.05;
  muitas.trocas.push({ tx: '0x' + String(i).padStart(64, 'a'), quando: q, tipo: compra ? 'compra' : 'venda', grao: (BigInt(5000 + i * 300) * E18).toString(), eth: compra ? '12000000000000' : null, graoPorEth: p });
}
muitas.agora = { quando: q + 3600, graoPorEth: p };
// queda forte depois: preço muda mais de 10x → escala log
const queda = structuredClone(real);
queda.trocas.push({ ...real.trocas[0], tx: '0x' + 'c'.repeat(64), quando: 1798000000, grao: (500000n * E18).toString(), graoPorEth: 4e9 });
queda.agora = { quando: 1798212000, graoPorEth: 4e9 };
const semDolar = { ...structuredClone(real), ethUsd: null, usdBrl: null };
const semTroca = { ...structuredClone(real), trocas: [] };
const semPreco = structuredClone(real); semPreco.trocas[0].graoPorEth = null; // troca que ainda não teve o preço completado

let resposta = real;
let falhar = false;
const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png' };
const srv = http.createServer((qq, r) => {
  const u = new URL(qq.url, 'http://x');
  const json = (s, o) => { r.statusCode = s; r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(o)); };
  if (u.pathname === '/api/estado') return json(200, { contrato: GRAO, chainId: 8453 });
  if (u.pathname === '/api/pool') return falhar ? json(502, { erro: 'falhou' }) : json(200, resposta);
  if (u.pathname.startsWith('/api/')) return json(404, { erro: 'não encontrado' });
  let f = path.join(SITE, decodeURIComponent(u.pathname));
  if (!f.startsWith(SITE)) { r.statusCode = 403; return r.end(); }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  else if (!path.extname(f)) f += '.html';
  if (!fs.existsSync(f)) { r.statusCode = 404; return r.end('404'); }
  r.setHeader('content-type', tipos[path.extname(f)] || 'application/octet-stream');
  fs.createReadStream(f).pipe(r);
}).listen(PORTA, '127.0.0.1');

const b = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
const erros = [];
let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra !== undefined ? ' — ' + extra : '')); console.log('ok  ', nome); ok++; };

async function abrir(caminho, vp = { width: 1280, height: 900 }, esquema = 'light') {
  const pg = await b.newPage({ viewport: vp, colorScheme: esquema, timezoneId: 'America/Sao_Paulo' });
  pg.on('pageerror', (e) => erros.push(caminho + ': ' + e.message));
  await pg.addInitScript(() => { window.GRAO_RPC = 'http://127.0.0.1:9/'; });
  await pg.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort()); // nada sai para a internet
  await pg.goto(`http://127.0.0.1:${PORTA}${caminho}`);
  await pg.waitForTimeout(700);
  return pg;
}
const visivel = (pg) => pg.$eval('#pg-caixa', (e) => !e.classList.contains('oculto') && e.offsetHeight > 0);

// 1. dados reais de hoje
let pg = await abrir('/trocar');
caso('caixa aparece com 1 troca', await visivel(pg));
caso('linha desenhada', (await pg.$$('#pg-grafico path.pg-linha')).length === 1);
caso('1 ponto de venda', (await pg.$$('#pg-grafico circle.pg-ponto.venda')).length === 1);
const preco = await pg.textContent('#pg-preco');
// 1e6/766060753 ETH × 1568,84 × 5,6779 ≈ R$ 11,63
caso('preço de 1 milhão em reais', /R\$\s?11,6\d/.test(preco), preco);
const varia = await pg.textContent('#pg-variacao');
caso('queda desde a criação (~−89%)', /−89,\d% desde a criação da pool \(06\/12\)/.test(varia), varia);
caso('queda em vermelho', (await pg.getAttribute('#pg-variacao', 'class')) === 'erro-texto');
const linha = await pg.$$eval('#pg-lista tr td', (t) => t.map((x) => x.textContent));
caso('tabela: horário de Brasília', linha[0] === '19/12, 11:24', linha[0]);
caso('tabela: venda de 100.000 GRAO', linha[1] === 'Venda' && linha[2] === '100.000', linha.join(' | '));
caso('tabela: ETH 0,000393', linha[3] === '0,000393', linha[3]);
caso('link da transação no Basescan', (await pg.getAttribute('#pg-lista a', 'href')).startsWith('https://basescan.org/tx/0xb0de5775'));
caso('total "1 troca até agora."', (await pg.textContent('#pg-total')) === '1 troca até agora.');
caso('link do GeckoTerminal com a pool', (await pg.getAttribute('#pg-gecko', 'href')) === `https://www.geckoterminal.com/base/pools/${POOL_ID}`);
caso('escala comum (variação de 9,3x): marca em R$ 0', (await pg.$$eval('#pg-grafico text', (t) => t.map((x) => x.textContent))).some((x) => /^R\$\s?0$/.test(x)));
const tit = await pg.$eval('#pg-grafico circle.pg-ponto title', (e) => e.textContent);
caso('dica do ponto em português', /venda de 100\.000 GRAO; preço depois: R\$/.test(tit), tit);
await pg.screenshot({ path: `${FOTOS}/pool-real.png`, fullPage: true });
await pg.close();

// 2. celular, escuro
pg = await abrir('/trocar', { width: 390, height: 844 }, 'dark');
caso('celular: cabe sem rolar de lado', await pg.evaluate(() => document.documentElement.scrollWidth <= 391));
await (await pg.$('#pg-caixa')).screenshot({ path: `${FOTOS}/pool-celular-escuro.png` });
await pg.close();

// 3. inglês
pg = await abrir('/en/trocar');
caso('EN: preço em US$', /^\$2\.0\d$/.test(await pg.textContent('#pg-preco')), await pg.textContent('#pg-preco'));
caso('EN: variação em inglês', /since the pool was created \(12\/06\)/.test(await pg.textContent('#pg-variacao')));
const lEn = await pg.$$eval('#pg-lista tr td', (t) => t.map((x) => x.textContent));
caso('EN: Sell 100,000', lEn[1] === 'Sell' && lEn[2] === '100,000', lEn.join(' | '));
caso('EN: 1 swap so far.', (await pg.textContent('#pg-total')) === '1 swap so far.');
await (await pg.$('#pg-caixa')).screenshot({ path: `${FOTOS}/pool-en.png` });
await pg.close();

// 4. muitas trocas (preço com mais de 10x de diferença → escala log)
resposta = muitas;
pg = await abrir('/trocar');
caso('41 pontos', (await pg.$$('#pg-grafico circle.pg-ponto')).length === 41);
caso('tabela mostra só as 10 últimas', (await pg.$$('#pg-lista tr')).length === 10);
const l1 = await pg.$$eval('#pg-lista tr:first-child td', (t) => t.map((x) => x.textContent));
caso('mais nova primeiro', l1[2] === '16.700', l1.join(' | '));
caso('compra sem ETH conhecido mostra —', (await pg.$$eval('#pg-lista td', (t) => t.map((x) => x.textContent))).includes('—'));
caso('41 trocas até agora.', (await pg.textContent('#pg-total')) === '41 trocas até agora.');
caso('subiu desde a última venda real mas ainda abaixo da criação: −64%, vermelho', /^−64,\d%/.test(await pg.textContent('#pg-variacao')) && (await pg.getAttribute('#pg-variacao', 'class')) === 'erro-texto', await pg.textContent('#pg-variacao'));
await (await pg.$('#pg-caixa')).screenshot({ path: `${FOTOS}/pool-muitas.png` });
await pg.close();

// 4b. queda de mais de 10x: escala log, sem marca em zero
resposta = queda;
pg = await abrir('/trocar');
const marcasLog = await pg.$$eval('#pg-grafico text', (t) => t.map((x) => x.textContent));
caso('escala log: nenhuma marca em R$ 0', !marcasLog.some((x) => /^R\$\s?0$/.test(x)), marcasLog.join(' | '));
caso('escala log: 2 pontos de venda', (await pg.$$('#pg-grafico circle.pg-ponto.venda')).length === 2);
await (await pg.$('#pg-caixa')).screenshot({ path: `${FOTOS}/pool-queda.png` });
await pg.close();

// 5. sem cotação do dólar: mostra em ETH
resposta = semDolar;
pg = await abrir('/trocar');
caso('sem dólar: preço em ETH', /^0,0013\d* ETH$/.test(await pg.textContent('#pg-preco')), await pg.textContent('#pg-preco'));
caso('sem dólar: nota fala em ETH', /em ETH\./.test(await pg.textContent('#pg-nota')));
await pg.close();

// 6. troca sem preço completado ainda: não quebra, linha vai da criação até agora
resposta = semPreco;
pg = await abrir('/trocar');
caso('sem preço da troca: caixa aparece', await visivel(pg));
caso('sem preço da troca: linha sem ponto', (await pg.$$('#pg-grafico circle.pg-ponto')).length === 0 && (await pg.$$('#pg-grafico path')).length === 1);
caso('sem preço da troca: tabela mostra —', (await pg.$$eval('#pg-lista td', (t) => t.map((x) => x.textContent)))[4] === '—');
await pg.close();

// 7. sem troca nenhuma: escondido
resposta = semTroca;
pg = await abrir('/trocar');
caso('sem troca: caixa escondida', !(await visivel(pg)));
await pg.close();

// 8. /api/pool fora do ar: escondido, resto da página segue
falhar = true; resposta = real;
pg = await abrir('/trocar');
caso('api falhou: caixa escondida', !(await visivel(pg)));
caso('api falhou: troca continua na tela', await pg.isVisible('#tr-valor'));
await pg.close();

caso('nenhum erro de JavaScript', erros.length === 0, erros.join('\n'));
await b.close();
srv.close();
console.log(`\n${ok} casos ok`);
