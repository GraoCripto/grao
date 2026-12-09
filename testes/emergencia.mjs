// Saque de emergência de verdade (Base Sepolia), com o site do Grão BLOQUEADO no navegador:
// a página é aberta do disco (file://), o arquivo do registro vem de uma cópia, e a "carteira"
// assina com a chave de teste da VPS. Também testa arquivo adulterado, endereço fora da lista e registro velho.
//   node testes/emergencia.mjs <pagina.html> <registro-em-vigor.json> <registro-velho.json> <conta> <chave-que-paga>
import { chromium } from 'playwright';
import fs from 'node:fs';
import { createWalletClient, createPublicClient, http } from '../servidor/node_modules/viem/_esm/index.js';
import { privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
import { baseSepolia } from '../servidor/node_modules/viem/_esm/chains/index.js';

const [pagina, arqRegistro, arqVelho, CONTA, arqChave] = process.argv.slice(2);
const RPC = 'https://sepolia.base.org';
const pagador = privateKeyToAccount(fs.readFileSync(arqChave, 'utf8').trim());
const escritor = createWalletClient({ chain: baseSepolia, transport: http(RPC), account: pagador });
const leitor = createPublicClient({ chain: baseSepolia, transport: http(RPC) });

const b = await chromium.launch();
const ctx = await b.newContext();
const bloqueados = [];
await ctx.route(/graocripto\.com\.br/, (r) => { bloqueados.push(r.request().url()); return r.abort(); });
const p = await ctx.newPage();
const erros = []; p.on('pageerror', (e) => erros.push(e.message));
await p.exposeFunction('carteiraNode', async (method, params) => {
  if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [pagador.address];
  if (method === 'eth_chainId') return '0x14a34';
  if (method.startsWith('wallet_')) return null;
  if (method === 'eth_sendTransaction') return escritor.sendTransaction({ to: params[0].to, data: params[0].data });
  if (method === 'eth_getTransactionReceipt') {
    const r = await leitor.getTransactionReceipt({ hash: params[0] }).catch(() => null);
    return r ? { status: r.status === 'success' ? '0x1' : '0x0' } : null;
  }
  throw new Error('método não simulado: ' + method);
});
await p.addInitScript(() => { window.ethereum = { request: ({ method, params }) => window.carteiraNode(method, params || []), on() {}, removeListener() {} }; });
await p.goto('file://' + pagina);
const texto = (id) => p.textContent('#' + id);
const esperar = (id, re, t = 20000) => p.waitForFunction(([i, r]) => new RegExp(r).test(document.getElementById(i).textContent), [id, re.source], { timeout: t });

// 1. arquivo adulterado: aumenta o saldo de alguém
const r = JSON.parse(fs.readFileSync(arqRegistro, 'utf8'));
const adulterado = structuredClone(r); adulterado.saldos[0][1] = (BigInt(adulterado.saldos[0][1]) + 10n ** 18n).toString();
fs.writeFileSync('/tmp/grao-adulterado.json', JSON.stringify(adulterado));
await p.setInputFiles('#arquivo', '/tmp/grao-adulterado.json');
await esperar('s-arquivo', /não aceito/);
console.log('adulterado →', await texto('s-arquivo'));

// 2. registro velho: aceito, mas avisa que não é o em vigor
await p.setInputFiles('#arquivo', arqVelho);
await esperar('s-rede', /Atenção|Confere/);
console.log('velho →', await texto('s-rede'));

// 3. registro em vigor
await p.setInputFiles('#arquivo', arqRegistro);
await esperar('s-rede', /Confere com o contrato|Atenção/);
console.log('em vigor →', await texto('s-arquivo'), '|', await texto('s-rede'));

// 4. endereço que não está na lista
await p.fill('#conta', '0x000000000000000000000000000000000000dead'); await p.click('#gerar');
await esperar('s-conta', /não está/);
console.log('fora da lista →', await texto('s-conta'));

// 5. saque de verdade
await p.fill('#conta', CONTA); await p.click('#gerar');
await esperar('s-conta', /Direito total/);
console.log('saldo →', await texto('s-conta'));
if (await p.isDisabled('#sacar')) console.log('botão de saque desativado (nada a sacar) →', await texto('s-saque'));
else { await p.click('#sacar'); await esperar('s-saque', /Saque feito|recusou|Não deu certo/, 120000); }
console.log('saque →', await texto('s-saque'));

// 6. de novo: nada mais a sacar, a rede recusa
await p.waitForTimeout(8000);
console.log('depois →', await texto('s-conta'));
console.log('pedidos ao site do Grão bloqueados:', bloqueados.length, bloqueados.slice(0, 3).join(' '));
console.log(erros.length ? 'ERROS JS: ' + erros.join(' | ') : 'sem erros de JavaScript');
await b.close();
