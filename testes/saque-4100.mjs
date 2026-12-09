// Saque pela página com uma "MetaMask" que recusa a primeira transação com 4100 (permissão perdida).
import { chromium } from 'playwright';
const SITE = 'http://127.0.0.1:3045', CONTA = '0x90f79bf6eb2c4f870365e785982e1f101e93b906';
const b = await chromium.launch(); const p = await (await b.newContext()).newPage();
const log = []; p.on('console', (m) => log.push(m.text())); p.on('pageerror', (e) => log.push('ERRO ' + e.message));
await p.addInitScript(({ conta }) => {
  let id = 0, recusou = false; window.__falharRecibo = true;
  window.__chamadas = [];
  window.ethereum = { async request({ method, params }) {
    window.__chamadas.push(method);
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [conta];
    if (method === 'wallet_requestPermissions') return [{ parentCapability: 'eth_accounts' }];
    if (method.startsWith('wallet_')) return null;
    if (method === 'eth_getTransactionReceipt' && window.__falharRecibo) throw Object.assign(new Error('recibo indisponível'), { code: -32603 });
    if (method === 'eth_sendTransaction' && !recusou) { recusou = true; const e = new Error('The requested method and/or account has not been authorized by the user.'); e.code = 4100; throw e; }
    const r = await fetch('http://127.0.0.1:8545', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params: params || [] }) }).then((x) => x.json());
    if (r.error) { const e = new Error(r.error.message); e.code = r.error.code; throw e; } return r.result; }, on() {}, removeListener() {} };
}, { conta: CONTA });
await p.goto(SITE + '/carteira'); await p.fill('#c-endereco', CONTA); await p.click('#c-consultar');
await p.waitForSelector('#c-resultado:not(.oculto)'); await p.click('#c-conectar');
await p.waitForSelector('#c-sacar:not(.oculto)'); console.log('botão:', await p.textContent('#c-sacar'));
await p.click('#c-sacar');
await p.waitForFunction(() => /Saque feito|não realizado|cancelado/.test(document.getElementById('c-saque-status').textContent), null, { timeout: 30000 });
console.log('status:', await p.textContent('#c-saque-status'));
console.log('registrado agora:', await p.textContent('#c-publicado'));
console.log('chamadas à carteira:', (await p.evaluate(() => window.__chamadas)).filter((m) => /send|Permission|request/.test(m)).join(' → '));
console.log(log.filter((l) => l.startsWith('ERRO')).join('\n') || 'sem erros de JavaScript');
await b.close();
