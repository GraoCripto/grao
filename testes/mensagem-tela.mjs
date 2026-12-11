// Tela da Mensagem no bloco com uma carteira de mentira (assina com uma chave de teste do anvil).
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createWalletClient, http } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';

const SITE = process.env.API, RPC = process.env.RPC_URL;
const A = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a');
const chain = { id: 31337, name: 'anvil', nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const carteira = createWalletClient({ chain, transport: http(RPC), account: A });
const b = await chromium.launch({ args: ['--disable-dev-shm-usage'] });
const erros = [];
let ok = 0;
const caso = (nome, cond, extra) => { assert.ok(cond, nome + (extra ? ' — ' + extra : '')); console.log('ok  ', nome); ok++; };

async function abrir(caminho, vp = { width: 1280, height: 900 }, esquema = 'light') {
  const p = await b.newPage({ viewport: vp, colorScheme: esquema });
  p.on('pageerror', (e) => erros.push(caminho + ': ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') erros.push(caminho + ' console: ' + m.text()); });
  p.on('dialog', (d) => d.accept());
  await p.exposeFunction('__enviarTx', async (tx) => carteira.sendTransaction({ to: tx.to, data: tx.data }));
  await p.addInitScript(({ conta, rpc }) => {
    let id = 0;
    window.ethereum = {
      async request({ method, params }) {
        if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [conta];
        if (method === 'eth_chainId') return '0x7a69';
        if (method === 'wallet_switchEthereumChain' || method === 'wallet_requestPermissions') return null;
        if (method === 'eth_sendTransaction') return window.__enviarTx(params[0]);
        const r = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) }).then((x) => x.json());
        if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code });
        return r.result;
      },
      on() {}, removeListener() {},
    };
  }, { conta: A.address, rpc: RPC });
  await p.goto(SITE + caminho);
  return p;
}

// 1. página em português: preço, prévia, contador e gravação pela carteira
let p = await abrir('/mensagem');
await p.waitForFunction(() => document.getElementById('g-preco').textContent !== '—');
caso('mostra o preço', (await p.textContent('#g-preco')) === '10.000');
caso('lista as mensagens já gravadas', (await p.locator('.g-item').count()) >= 2);
await p.fill('#g-texto', 'a'.repeat(125));
caso('contador avisa quando passa de 120', (await p.getAttribute('.g-contador', 'class')).includes('passou'));
caso('erro de texto longo aparece', await p.isVisible('#g-erro-texto'));
const TEXTO = 'Gravada pela tela, com acentuação e emoji 🔥';
await p.fill('#g-texto', TEXTO);
caso('prévia mostra o texto', (await p.textContent('#g-previa-texto')) === TEXTO);
await p.click('#g-conectar');
await p.waitForFunction(() => /GRAO\./.test(document.getElementById('g-saldo').textContent));
caso('mostra o saldo da carteira conectada', /59\.900/.test(await p.textContent('#g-saldo')), await p.textContent('#g-saldo'));
caso('botão de gravar liberado', await p.isEnabled('#g-gravar'));
// bloco escolhido: avisos e gravação num bloco certo
const ult = await p.evaluate(() => fetch('/api/mensagens').then((r) => r.json()).then((r) => ({ u: r.ultimoBloco, oc: r.ocupados })));
await p.fill('#g-bloco', '1');
caso('bloco que já saiu: avisa para onde vai', /já saiu/.test(await p.textContent('#g-bloco-aviso')), await p.textContent('#g-bloco-aviso'));
await p.fill('#g-bloco', String(ult.oc[ult.oc.length - 1]));
caso('bloco já reservado: avisa e mostra o próximo livre', /já tem mensagem reservada/.test(await p.textContent('#g-bloco-aviso')), await p.textContent('#g-bloco-aviso'));
await p.fill('#g-bloco', '1.5');
caso('número inválido: não deixa gravar', await p.isDisabled('#g-gravar'));
const ALVO = ult.u + 30;
await p.fill('#g-bloco', String(ALVO));
caso('bloco livre: avisa que fica reservado', /^Livre! O bloco #[\d.]+ sai daqui a uns 3\d min/.test(await p.textContent('#g-bloco-aviso')), await p.textContent('#g-bloco-aviso'));
caso('prévia diz o bloco reservado', /reservado/.test(await p.textContent('#g-previa-bloco')));
await p.screenshot({ path: '/s/msg-antes.png', fullPage: true });
await p.click('#g-gravar');
await p.waitForFunction(() => /Pronto!|não virou/.test(document.getElementById('g-status').textContent), null, { timeout: 120_000 }).catch(async (e) => { console.log('STATUS:', await p.textContent('#g-status'), erros); throw e; });
const st = await p.textContent('#g-status');
caso('gravou no bloco escolhido', st === `Pronto! Sua mensagem vai aparecer no bloco #${ALVO.toLocaleString('pt-BR')}.`, st);
caso('o campo do bloco esvazia depois de gravar', (await p.inputValue('#g-bloco')) === '');
await p.waitForFunction((t) => [...document.querySelectorAll('.g-citacao')].some((q) => q.textContent === t), TEXTO);
caso('a mensagem nova aparece na lista', true);
await p.waitForFunction(() => /49\.900/.test(document.getElementById('g-saldo').textContent));
caso('depois de gravar: aviso continua e o saldo atualiza', /^Pronto!/.test(await p.textContent('#g-status')));
await p.screenshot({ path: '/s/msg-depois.png', fullPage: true });
await p.close();

// 2. inglês, celular e modo escuro
p = await abrir('/en/mensagem', { width: 390, height: 844 }, 'dark');
await p.waitForFunction(() => document.getElementById('g-preco').textContent !== '—');
caso('em inglês: preço com separador inglês', (await p.textContent('#g-preco')) === '10,000');
caso('em inglês: fila em inglês', /queue/.test(await p.textContent('#g-fila')));
caso('celular sem rolagem lateral', (await p.evaluate(() => document.documentElement.scrollWidth)) <= 390);
await p.screenshot({ path: '/s/msg-en-cel.png', fullPage: true });
await p.close();

// 3. o bloco com mensagem no explorador e no Ao vivo
const n = Number(process.env.MSG_BLOCO);
p = await abrir('/blocos?bloco=' + n);
await p.waitForSelector('#b-detalhe .g-citacao', { timeout: 20_000 });
caso('explorador mostra a mensagem no detalhe do bloco', /De grão em grão/.test(await p.textContent('#b-detalhe .g-citacao')));
caso('explorador marca o bloco com 💬 na lista', /💬/.test(await p.textContent(`#linha-${n}`)));
await p.locator('#b-detalhe').screenshot({ path: '/s/msg-explorador.png' });
await p.close();
p = await abrir('/ao-vivo');
await p.waitForSelector('#av-mensagem .g-citacao', { timeout: 20_000 });
caso('Ao vivo mostra a última mensagem', (await p.textContent('#av-mensagem .g-citacao')).length > 0);
await p.close();

console.log('erros no navegador:', erros.length ? erros : 'nenhum');
assert.equal(erros.length, 0);
console.log(`\n${ok} casos ok na tela`);
await b.close();
