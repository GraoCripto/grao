// Tela do Apelido no ranking com uma carteira de mentira (assina com uma chave de teste do anvil).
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

const A_END = A.address.toLowerCase();

// 1. página em português: conferência do nome antes de pagar, prévia e pagamento pela carteira
let p = await abrir('/apelido');
await p.waitForFunction(() => document.getElementById('n-preco').textContent !== '—');
caso('mostra o preço', (await p.textContent('#n-preco')) === '5.000');
await p.click('#n-conectar');
await p.waitForFunction(() => /GRAO\./.test(document.getElementById('n-saldo').textContent));
caso('mostra o nome atual da carteira conectada', (await p.textContent('#n-atual')) === 'Minerador Teste 🌾', await p.textContent('#n-atual'));
const estado = (sel) => p.textContent(sel);
const esperarLivre = (re) => p.waitForFunction((r) => new RegExp(r).test(document.getElementById('n-livre').textContent), re.source, { timeout: 10_000 });
await p.fill('#n-nome', 'Admin do Grão');
await esperarLivre(/reservada/);
caso('palavra reservada: avisa antes de pagar e o botão fica travado', await p.isDisabled('#n-gravar'));
await p.fill('#n-nome', 'Minerador Teste 🌾');
await esperarLivre(/já é o seu nome/);
caso('o próprio nome atual: avisa e não deixa pagar de novo', await p.isDisabled('#n-gravar'));
await p.fill('#n-nome', 'ze 71999991234');
await esperarLivre(/livre/);
caso('nome com número longo: mostra o aviso de aprovação', await p.isVisible('#n-aviso-revisao'));
const NOME = 'Fazenda do Zé 🌾';
await p.fill('#n-nome', NOME);
await esperarLivre(/✓ Nome livre/);
caso('nome livre: botão liberado e sem aviso de aprovação', (await p.isEnabled('#n-gravar')) && !(await p.isVisible('#n-aviso-revisao')));
caso('prévia mostra o nome com o endereço curto', (await estado('#n-previa-nome')) === NOME && (await estado('#n-previa-end')).includes(A_END.slice(0, 6)));
await p.screenshot({ path: '/s/apelido-antes.png', fullPage: true });
await p.click('#n-gravar');
await p.waitForFunction(() => /Pronto!|não foi aceito/.test(document.getElementById('n-status').textContent), null, { timeout: 120_000 }).catch(async (e) => { console.log('STATUS:', await p.textContent('#n-status'), erros); throw e; });
caso('pagou e disse o nome novo', /^Pronto! Agora você aparece como "Fazenda do Zé 🌾" no ranking\.$/.test(await estado('#n-status')), await estado('#n-status'));
await p.waitForFunction((n) => document.getElementById('n-atual').textContent === n, NOME);
caso('o nome atual mudou e aparece na lista', (await p.locator('#n-lista .g-nome-texto', { hasText: NOME }).count()) === 1);
await p.screenshot({ path: '/s/apelido-depois.png', fullPage: true });
await p.close();

// 2. o nome aparece no ranking e no explorador
p = await abrir('/transparencia');
await p.waitForFunction((n) => [...document.querySelectorAll('#t-ranking .g-nome-texto')].some((x) => x.textContent === n), NOME, { timeout: 20_000 });
caso('ranking mostra o nome no lugar do endereço', true);
await p.close();
p = await abrir('/blocos?bloco=' + process.env.MSG_BLOCO);
await p.waitForFunction((n) => [...document.querySelectorAll('#b-detalhe .g-nome-texto')].some((x) => x.textContent === n), NOME, { timeout: 20_000 });
caso('explorador mostra o nome em "Quem minerou"', true);
await p.close();

// 3. inglês, celular e modo escuro
p = await abrir('/en/apelido', { width: 390, height: 844 }, 'dark');
await p.waitForFunction(() => document.getElementById('n-preco').textContent !== '—');
caso('em inglês: preço com separador inglês', (await p.textContent('#n-preco')) === '5,000');
await p.fill('#n-nome', 'fazenda_do_ze🌾');
await p.waitForFunction(() => /someone else|belongs/.test(document.getElementById('n-livre').textContent), null, { timeout: 10_000 });
caso('em inglês: nome de outra pessoa (sem acento) aparece como ocupado', true);
caso('celular sem rolagem lateral', (await p.evaluate(() => document.documentElement.scrollWidth)) <= 390);
await p.screenshot({ path: '/s/apelido-en-cel.png', fullPage: true });
await p.close();

// 4. página de saques (os dois saques de teste do começo: A 100.000 e B 5.000)
const rs = await fetch(SITE + '/api/saques').then((x) => x.json());
caso('API de saques: 2 saques, 2 carteiras, 105.000 GRAO', rs.saques === 2 && rs.contas === 2 && rs.sacado === (105_000n * 10n ** 18n).toString(), JSON.stringify(rs).slice(0, 300));
caso('cada saque tem hora, valor e o total da carteira', rs.lista.every((s) => s.quando > 0 && BigInt(s.valor) > 0n && s.total === s.valor));
p = await abrir('/saques');
await p.waitForFunction(() => document.querySelectorAll('#s-lista tr').length === 2 && document.getElementById('s-total').textContent !== '—');
caso('página de saques mostra o total e as 2 linhas', (await p.textContent('#s-total')) === '105.000', await p.textContent('#s-total'));
caso('na página de saques, A aparece pelo apelido', (await p.locator('#s-lista .g-nome-texto', { hasText: NOME }).count()) === 1);
await p.screenshot({ path: '/s/saques.png', fullPage: true });
await p.close();
p = await abrir('/transparencia');
caso('cartão Sacado da Transparência tem o link para os saques', (await p.getAttribute('a.n-link', 'href')) === '/saques');
await p.close();
p = await abrir('/en/saques', { width: 390, height: 844 }, 'dark');
await p.waitForFunction(() => document.querySelectorAll('#s-lista tr').length === 2);
caso('saques em inglês, celular: separador inglês e sem rolagem lateral', (await p.textContent('#s-total')) === '105,000' && (await p.evaluate(() => document.documentElement.scrollWidth)) <= 390);
await p.screenshot({ path: '/s/saques-en-cel.png', fullPage: true });
await p.close();

await b.close();
console.log('erros no navegador:', erros.length ? erros : 'nenhum');
assert.equal(erros.length, 0);
console.log(`${ok} casos ok na tela do apelido`);
