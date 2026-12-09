// Vínculo legítimo: a mesma frase que o navegador assina (site-src/js/identidade.js) precisa ser aceita.
import { generatePrivateKey, privateKeyToAccount } from '../servidor/node_modules/viem/_esm/accounts/index.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const fonte = fs.readFileSync(new URL('../site-src/js/identidade.js', import.meta.url), 'utf8');
const modelo = fonte.match(/message: `([^`]+)`/)[1];
const a = privateKeyToAccount(generatePrivateKey());
const conta = a.address.toLowerCase(), destino = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';
const mensagem = modelo.replace('${conta.toLowerCase()}', conta).replace('${destino.toLowerCase()}', destino.toLowerCase());
const r = await fetch('http://127.0.0.1:3040/api/vincular', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ conta, destino, assinatura: await a.signMessage({ message: mensagem }) }) });
assert.equal(r.status, 200, await r.text());
console.log('ok   vínculo legítimo aceito com a frase:', mensagem.slice(0, 40) + '…');
