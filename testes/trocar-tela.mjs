// Tela da página Trocar contra uma CÓPIA da Base (anvil --fork-url): pool e contratos reais da Uniswap,
// ETH de mentira numa conta nova. Um servidor mínimo entrega o site montado (site/) e /api/estado.
// Nada vai para a rede real.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createPublicClient, createWalletClient, http as httpViem, parseEther, formatEther } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount, generatePrivateKey } from '../servidor/node_modules/viem/_esm/accounts/index.js';
import { base } from '../servidor/node_modules/viem/_esm/chains/index.js';

const RPC = process.env.RPC_URL, PORTA = 3097;
const GRAO = '0x6c926f07d7f058ba22cc2b2b5ba8632f4b698ade';
const SITE = path.resolve('../site');
const chain = { ...base, rpcUrls: { default: { http: [RPC] } } };
const l = createPublicClient({ chain, transport: httpViem(RPC) });
const A = privateKeyToAccount(generatePrivateKey());
const carteira = createWalletClient({ chain, transport: httpViem(RPC), account: A });
const saldoGrao = async () => l.readContract({ address: GRAO, abi: [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] }], functionName: 'balanceOf', args: [A.address] });
const darEth = (v) => l.request({ method: 'anvil_setBalance', params: [A.address, '0x' + parseEther(v).toString(16)] });
await darEth('100');

// servidor mínimo: arquivos do site + /api/estado
const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' };
const srv = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/api/estado') { r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify({ contrato: GRAO, chainId: 8453 })); }
  if (u.pathname.startsWith('/api/')) { r.statusCode = 404; r.setHeader('content-type', 'application/json'); return r.end('{"erro":"não encontrado"}'); }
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
let recusar = false;

async function abrir(caminho, vp = { width: 1280, height: 900 }, esquema = 'light') {
  const p = await b.newPage({ viewport: vp, colorScheme: esquema });
  p.on('pageerror', (e) => erros.push(caminho + ': ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') erros.push(caminho + ' console: ' + m.text()); });
  p.on('dialog', (d) => d.accept());
  await p.exposeFunction('__enviarTx', async (tx) => {
    if (recusar) throw Object.assign(new Error('User rejected'), { code: 4001 });
    return carteira.sendTransaction({ to: tx.to, data: tx.data, value: tx.value ? BigInt(tx.value) : 0n });
  });
  await p.addInitScript(({ conta, rpc }) => {
    let id = 0;
    window.GRAO_RPC = rpc;
    window.ethereum = {
      async request({ method, params }) {
        if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [conta];
        if (method === 'eth_chainId') return '0x2105';
        if (method === 'wallet_switchEthereumChain' || method === 'wallet_requestPermissions') return null;
        if (method === 'eth_sendTransaction') {
          try { return await window.__enviarTx(params[0]); } catch (e) { throw Object.assign(new Error(e.message), { code: /rejected/i.test(e.message) ? 4001 : -32000 }); }
        }
        const r = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) }).then((x) => x.json());
        if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code, data: r.error.data });
        return r.result;
      },
      on() {}, removeListener() {},
    };
  }, { conta: A.address, rpc: RPC });
  await p.goto(`http://127.0.0.1:${PORTA}${caminho}`);
  return p;
}
const txt = (p, sel) => p.textContent(sel);
const esperarSaida = (p) => p.waitForFunction(() => { const s = document.getElementById('tr-saida').textContent; return s !== '…' && s !== '0'; }, null, { timeout: 30_000 });
const esperarStatus = (p, re) => p.waitForFunction((r) => new RegExp(r).test(document.getElementById('tr-status').textContent), re.source, { timeout: 120_000 })
  .catch(async (e) => { console.log('STATUS:', await txt(p, '#tr-status'), erros); throw e; });

// 1. português, sem carteira conectada: cotação pela RPC
let p = await abrir('/trocar');
caso('menu tem o link Trocar', (await p.locator('nav a[href="/trocar"]').count()) === 1);
await p.waitForFunction(() => /GRAO/.test(document.getElementById('tr-preco-pool').textContent), null, { timeout: 30_000 });
caso('mostra o preço atual da pool', /^1 ETH = [\d.]+ GRAO$/.test(await txt(p, '#tr-preco-pool')), await txt(p, '#tr-preco-pool'));
await p.fill('#tr-valor', '0,00005');
await esperarSaida(p);
caso('cota 0,00005 ETH antes de conectar', /^[\d.]+,?\d*$/.test(await txt(p, '#tr-saida')) && !(await p.isVisible('#tr-trocar')), await txt(p, '#tr-saida'));
caso('sem aviso, a caixa "Entendi" fica escondida', !(await p.isVisible('#tr-entendi-caixa')) && !(await p.isVisible('#tr-aviso')));
caso('mostra preço, diferença e mínimo', /GRAO/.test(await txt(p, '#tr-preco')) && /%/.test(await txt(p, '#tr-impacto')) && /GRAO$/.test(await txt(p, '#tr-minimo')));

// 2. conecta e compra
await p.click('#tr-conectar');
await p.waitForFunction(() => /ETH$/.test(document.getElementById('tr-saldo-entra').textContent));
caso('mostra o saldo de ETH da carteira', /Na sua carteira: 100 ETH/.test(await txt(p, '#tr-saldo-entra')), await txt(p, '#tr-saldo-entra'));
await p.fill('#tr-valor', '0,0005');
await esperarSaida(p);
await p.waitForFunction(() => !document.getElementById('tr-trocar').disabled);
const prometido = await txt(p, '#tr-saida');
const g0 = await saldoGrao();
await p.screenshot({ path: '/s/trocar-compra-antes.png', fullPage: true });
await p.click('#tr-trocar');
await esperarStatus(p, /Pronto!|recusou|demorando|Não deu/);
caso('compra feita', /^Pronto! Troca feita\. Ver na rede$/.test(await txt(p, '#tr-status')), await txt(p, '#tr-status'));
const ganhou = (await saldoGrao()) - g0;
const prometidoWei = parseEther(prometido.replace(/\./g, '').replace(',', '.'));
caso('recebeu o GRAO cotado na tela (diferença < 0,01 GRAO)', ganhou >= prometidoWei - parseEther('0.01') && ganhou <= prometidoWei + parseEther('0.01'), `${formatEther(ganhou)} vs ${prometido}`);
caso('o link vai para o Basescan', /basescan\.org\/tx\/0x/.test(await p.getAttribute('#tr-status a', 'href')));

// 3. diferença grande trava o botão até marcar "Entendi"
await p.fill('#tr-valor', '0,02');
await esperarSaida(p);
await p.waitForFunction(() => !document.getElementById('tr-aviso').classList.contains('oculto'));
caso('aviso de preço com diferença grande', /abaixo do preço atual/.test(await txt(p, '#tr-aviso')), await txt(p, '#tr-aviso'));
caso('botão travado até marcar Entendi', (await p.isVisible('#tr-entendi-caixa')) && (await p.isDisabled('#tr-trocar')));
await p.check('#tr-entendi');
caso('marcar Entendi libera o botão', await p.isEnabled('#tr-trocar'));
await p.screenshot({ path: '/s/trocar-aviso.png', fullPage: true });

// 4. valor maior que a pool aguenta
await p.fill('#tr-valor', '5');
await p.waitForFunction(() => /não tem GRAO suficiente/.test(document.getElementById('tr-aviso').textContent), null, { timeout: 30_000 });
caso('5 ETH: avisa que a pool não tem GRAO suficiente e não deixa trocar', await p.isDisabled('#tr-trocar'));

// 5. cancelar na carteira
await p.fill('#tr-valor', '0,0001');
await esperarSaida(p);
await p.waitForFunction(() => !document.getElementById('tr-trocar').disabled);
recusar = true;
const gAntes = await saldoGrao();
await p.click('#tr-trocar');
await esperarStatus(p, /Cancelado/);
recusar = false;
caso('cancelar na carteira: avisa e nada muda', (await saldoGrao()) === gAntes);

// 6. venda: autorização na 1ª vez e troca
await p.click('#tr-vender');
caso('vender: moedas trocam de lugar', (await txt(p, '#tr-moeda-entra')) === 'GRAO' && (await txt(p, '#tr-moeda-sai')) === 'ETH' && (await p.isVisible('#tr-tudo')));
const meu = await saldoGrao();
const vender = formatEther(meu / 3n).replace('.', ',');
await p.fill('#tr-valor', vender);
await esperarSaida(p);
await p.waitForFunction(() => !document.getElementById('tr-autorizar').classList.contains('oculto'));
caso('pede autorização antes da 1ª venda e trava Vender', await p.isDisabled('#tr-trocar'));
await p.click('#tr-autorizar');
await esperarStatus(p, /Autorizado|recusou|Não deu/);
caso('autorização feita', /Autorizado/.test(await txt(p, '#tr-status')), await txt(p, '#tr-status'));
await p.waitForFunction(() => document.getElementById('tr-autorizar').classList.contains('oculto') && !document.getElementById('tr-trocar').disabled, null, { timeout: 30_000 });
const e0 = await l.getBalance({ address: A.address });
await p.click('#tr-trocar');
await esperarStatus(p, /Pronto!|recusou|demorando|Não deu/);
caso('venda feita', /^Pronto! Troca feita/.test(await txt(p, '#tr-status')), await txt(p, '#tr-status'));
caso('o GRAO saiu e o ETH entrou', (await saldoGrao()) < meu && (await l.getBalance({ address: A.address })) > e0 - parseEther('0.00001'));
await p.click('#tr-tudo');
await esperarSaida(p);
caso('botão Tudo põe o saldo inteiro de GRAO', parseEther((await p.inputValue('#tr-valor')).replace(/\./g, '').replace(',', '.')) === (await saldoGrao()));
await p.close();

// 7. saldo de ETH insuficiente
await darEth('0.0005');
p = await abrir('/trocar');
await p.click('#tr-conectar');
await p.waitForFunction(() => /ETH$/.test(document.getElementById('tr-saldo-entra').textContent));
await p.fill('#tr-valor', '0,0005');
await p.waitForFunction(() => /insuficiente/.test(document.getElementById('tr-aviso').textContent), null, { timeout: 30_000 });
caso('ETH insuficiente (contando a taxa): avisa e não deixa comprar', await p.isDisabled('#tr-trocar'));
await p.close();

// 8. inglês, celular e modo escuro
p = await abrir('/en/trocar', { width: 390, height: 844 }, 'dark');
caso('inglês: título e botões', (await txt(p, 'h1')) === 'Swap ETH and GRAO' && (await txt(p, '#tr-comprar')) === 'Buy GRAO');
await p.fill('#tr-valor', '0.0001');
await esperarSaida(p);
caso('inglês: cota com ponto decimal', /GRAO/.test(await txt(p, '#tr-preco')));
await p.screenshot({ path: '/s/trocar-celular-escuro.png', fullPage: true });
const larg = await p.evaluate(() => document.documentElement.scrollWidth);
caso('celular: nada passa da largura da tela', larg <= 390, larg);
await p.close();

// 9. página inicial aponta para Trocar
p = await abrir('/');
caso('início: botões de comprar e vender levam a /trocar', (await p.locator('a[href="/trocar"]').count()) >= 2);
await p.close();

// na página inicial o servidor mínimo não tem /api/mercado etc.: 404 esperado só lá
const reais = erros.filter((x) => !(x.startsWith('/ console:') && /status of 404/.test(x)));
caso('nenhum erro no navegador (inclui a trava de segurança CSP)', reais.length === 0, reais.join(' | '));
await b.close();
srv.close();
console.log(`\n${ok} casos ok`);
