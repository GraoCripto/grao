// Monta o site estático (site/) e o pacote do minerador para computador.
//   node scripts/montar.mjs
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const raiz = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const src = path.join(raiz, 'site-src');
const saida = process.env.SAIDA_SITE || path.join(raiz, 'site');
const versao = Date.now().toString(36);
// REDE=teste põe a faixa de aviso em todas as páginas (fase na Base Sepolia)
// AVISO="texto" põe uma faixa com esse texto (ex.: abertura adiada); tem prioridade sobre REDE=teste
const avisoRede = process.env.AVISO
  ? `<div class="faixa-teste" role="note">${process.env.AVISO}</div>\n`
  : process.env.REDE === 'teste'
  ? '<div class="faixa-teste" role="note"><strong>Fase de testes</strong> na rede Base Sepolia: o GRAO daqui não vale nada e será zerado no lançamento oficial.</div>\n'
  : '';

// Trava de segurança do navegador (Content-Security-Policy): só roda script do próprio site, e os
// pedaços de script dentro da página entram pelo resumo (hash) do conteúdo. Protege a carteira do
// navegador contra código injetado. As RPCs públicas ficam liberadas (a página Conferir aceita
// qualquer RPC https). frame-ancestors não vale em <meta>: vai no cabeçalho do nginx.
function comCsp(html) {
  const resumos = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
  const csp = [
    "default-src 'self'",
    `script-src 'self' ${resumos.join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self' https: http://127.0.0.1:* http://localhost:*", // o endereço local é o dos testes (anvil)
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
  return html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${csp}">`);
}

fs.mkdirSync(path.join(saida, 'js'), { recursive: true });
fs.mkdirSync(path.join(saida, 'download'), { recursive: true });

// páginas: português na raiz, inglês em /en (paginas-en/, mesmo nome de arquivo)
const IDIOMAS = [
  { pasta: 'paginas', molde: 'molde.html', saida: saida, prefixo: '' },
  { pasta: 'paginas-en', molde: 'molde-en.html', saida: path.join(saida, 'en'), prefixo: '/en' },
];
const endereco = (prefixo, arq) => (arq === 'index.html' ? prefixo + '/' : `${prefixo}/${arq.replace(/\.html$/, '')}`);
const SITE = 'https://graocripto.com.br';
for (const id of IDIOMAS) {
  if (!fs.existsSync(path.join(src, id.pasta))) continue;
  fs.mkdirSync(id.saida, { recursive: true });
  const molde = fs.readFileSync(path.join(src, id.molde), 'utf8');
  const outro = IDIOMAS.find((x) => x !== id);
  for (const arq of fs.readdirSync(path.join(src, id.pasta))) {
    const texto = fs.readFileSync(path.join(src, id.pasta, arq), 'utf8');
    const [cabeca, ...resto] = texto.split('\n---\n');
    const meta = Object.fromEntries(cabeca.split('\n').map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
    const scripts = (meta.scripts || '').split(',').map((s) => s.trim()).filter(Boolean)
      .map((s) => `<script type="module" src="/js/${s}.js?v=${versao}"></script>`).join('\n');
    // a mesma página no outro idioma (se ainda não existir, vai para o início dele)
    const temOutro = fs.existsSync(path.join(src, outro.pasta, arq));
    const urlOutro = temOutro ? endereco(outro.prefixo, arq) : endereco(outro.prefixo, 'index.html');
    const alternativos = temOutro
      ? [[id.prefixo ? 'en' : 'pt-BR', endereco(id.prefixo, arq)], [outro.prefixo ? 'en' : 'pt-BR', urlOutro]]
        .map(([l, u]) => `<link rel="alternate" hreflang="${l}" href="${SITE}${u}">`).join('\n')
      : '';
    const html = molde
      .replaceAll('{{titulo}}', meta.titulo)
      .replaceAll('{{descricao}}', meta.descricao)
      .replaceAll('{{versao}}', versao)
      .replaceAll('{{outro_idioma}}', urlOutro)
      .replace('{{alternativos}}', alternativos)
      .replace('{{aviso_rede}}', avisoRede)
      .replace('{{scripts}}', scripts)
      .replace('{{conteudo}}', resto.join('\n---\n'));
    fs.writeFileSync(path.join(id.saida, arq), comCsp(html));
  }
}
fs.copyFileSync(path.join(src, 'grao.css'), path.join(saida, 'grao.css'));
fs.mkdirSync(path.join(saida, 'fontes'), { recursive: true });
for (const f of fs.readdirSync(path.join(src, 'fontes'))) fs.copyFileSync(path.join(src, 'fontes', f), path.join(saida, 'fontes', f));
// logo do token (Basescan e carteiras): divulgacao/basescan/
for (const f of ['grao-logo.svg', 'grao-logo-32.svg', 'grao-logo-32.png', 'grao-logo-256.png']) fs.copyFileSync(path.join(raiz, 'divulgacao', 'basescan', f), path.join(saida, f));
// o quadro do selo (abre dentro de um iframe em outros sites): página própria, sem o molde
fs.writeFileSync(path.join(saida, 'selo-quadro.html'), fs.readFileSync(path.join(src, 'selo-quadro.html'), 'utf8').replaceAll('{{versao}}', versao));
fs.writeFileSync(path.join(saida, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><ellipse cx="16" cy="16" rx="9" ry="13" transform="rotate(30 16 16)" fill="#b7791f"/><path d="M11 25 C 15 18, 17 13, 22 7" stroke="#f6e7c8" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>');

const comum = { bundle: true, minify: true, target: ['es2020'], legalComments: 'none', logLevel: 'warning',
  define: { VERSAO_DO_SITE: JSON.stringify(versao) } }; // ver site-src/js/versao.js
const paginas = fs.readdirSync(path.join(src, 'js')).filter((f) => f.startsWith('pagina-') || f === 'base.js' || f === 'barra-mineracao.js' || f === 'selo-quadro.js');
await build({ ...comum, entryPoints: paginas.map((f) => path.join(src, 'js', f)), outdir: path.join(saida, 'js'), format: 'esm' });
await build({ ...comum, entryPoints: [path.join(src, 'js', 'trabalhador.js')], outfile: path.join(saida, 'js', 'trabalhador.js'), format: 'iife' });
await build({ ...comum, entryPoints: [path.join(src, 'js', 'trabalhador-gpu.js')], outfile: path.join(saida, 'js', 'trabalhador-gpu.js'), format: 'iife' });
await build({ ...comum, entryPoints: [path.join(src, 'js', 'coordenador.js')], outfile: path.join(saida, 'js', 'coordenador.js'), format: 'iife' });
await build({ ...comum, entryPoints: [path.join(src, 'js', 'selo.js')], outfile: path.join(saida, 'selo.js'), format: 'iife' });

// ferramenta de conferência para o computador: um arquivo só, roda com `node grao-conferir.mjs`
await build({ ...comum, minify: false, entryPoints: [path.join(raiz, 'scripts', 'conferir.mjs')], outfile: path.join(saida, 'download', 'grao-conferir.mjs'), format: 'esm', platform: 'node', target: ['node18'],
  banner: { js: "// Grão — conferência independente. Código-fonte: comum/conferir.js. Uso: node grao-conferir.mjs [--rpc URL]\nimport { createRequire as __criarRequire } from 'node:module'; const require = __criarRequire(import.meta.url);" } });

// saque de emergência: um HTML só, com o script dentro, que funciona sem o servidor do Grão
{
  const r = await build({ ...comum, entryPoints: [path.join(src, 'emergencia', 'emergencia.js')], format: 'iife', write: false });
  const js = r.outputFiles[0].text.replaceAll('</script', '<\\/script');
  const html = fs.readFileSync(path.join(src, 'emergencia', 'saque-emergencia.html'), 'utf8').replace('{{script}}', () => js);
  fs.writeFileSync(path.join(saida, 'saque-emergencia.html'), html);
  fs.writeFileSync(path.join(saida, 'download', 'grao-saque-emergencia.html'), html);
}

// minerador para computador (um arquivo só, roda com `node graominer.cjs`)
const pasta = process.env.SAIDA_MINERADOR || path.join(raiz, 'minerador', 'dist');
fs.mkdirSync(pasta, { recursive: true });
await build({
  ...comum, minify: false, platform: 'node', target: ['node18'], format: 'cjs',
  entryPoints: [path.join(raiz, 'minerador', 'minerar.mjs')], outfile: path.join(pasta, 'graominer.cjs'),
  define: process.env.SERVIDOR_PADRAO ? { 'SERVIDOR_PADRAO_DEFINIDO': JSON.stringify(process.env.SERVIDOR_PADRAO) } : {},
});
// Dois cliques: o próprio minerador pergunta o endereço (e lembra em endereco.txt) e a intensidade.
// Também aceita: minerar.bat SEU_ENDERECO [leve|medio|maximo]
fs.writeFileSync(path.join(pasta, 'minerar.bat'), [
  '@echo off',
  'title Grao - minerador',
  'cd /d "%~dp0"',
  'where node >nul 2>nul || (echo Falta instalar o Node.js: https://nodejs.org & pause & exit /b 1)',
  'start "" /low /b /wait node "%~dp0graominer.cjs" %*',
  'pause',
  '',
].join('\r\n'));
// Linux e Mac: ./minerar.sh (pergunta o endereço igual ao Windows), prioridade mínima com nice
fs.writeFileSync(path.join(pasta, 'minerar.sh'), [
  '#!/bin/sh',
  '# Grão (GRAO) - minerador. Linux/Mac: ./minerar.sh  (ou: ./minerar.sh 0xSEU_ENDERECO [leve|medio|maximo])',
  'cd "$(dirname "$0")" || exit 1',
  'if ! command -v node >/dev/null 2>&1; then',
  '  echo "Falta instalar o Node.js 18+ / Node.js 18+ is required: https://nodejs.org"',
  '  exit 1',
  'fi',
  'exec nice -n 19 node graominer.cjs "$@"',
  '',
].join('\n'), { mode: 0o755 });
fs.writeFileSync(path.join(pasta, 'LEIA-ME.txt'), [
  'Grão (GRAO) — minerador para computador',
  '',
  '1. Instale o Node.js (https://nodejs.org), versão 18 ou mais nova.',
  '2. Windows: dê dois cliques em minerar.bat, cole o endereço da sua carteira e',
  '   escolha a intensidade. Da próxima vez ele já lembra o endereço.',
  '   Linux/Mac: abra o terminal nesta pasta e rode ./minerar.sh',
  '   (ou: ./minerar.sh 0xSEU_ENDERECO medio)',
  '',
  'Intensidade (opcional, no fim): leve (padrão), medio ou maximo.',
  'O minerador roda em prioridade baixa e nunca pede senha, chave ou as 12 palavras.',
  'Ele só precisa do endereço público da sua carteira, que é para onde o GRAO vai.',
  '',
  'Projeto experimental. O GRAO não é investimento e pode nunca valer nada.',
].join('\r\n'));
fs.writeFileSync(path.join(pasta, 'README.txt'), [
  'GRAO (Grão) — desktop miner',
  '',
  '1. Install Node.js (https://nodejs.org), version 18 or newer.',
  '2. Windows: double-click minerar.bat, paste your wallet address and choose the',
  '   intensity. Next time it remembers the address.',
  '   Linux/Mac: open a terminal in this folder and run ./minerar.sh',
  '   (or: ./minerar.sh 0xYOUR_ADDRESS medium)',
  '',
  'Intensity (optional, at the end): light (default), medium or max.',
  'The miner runs at low priority and never asks for a password, private key or seed phrase.',
  'It only needs your public wallet address, which is where the GRAO goes.',
  'Messages are in English unless your system is in Portuguese (GRAO_IDIOMA=en forces English).',
  '',
  'Experimental project. GRAO is not an investment and may never be worth anything.',
].join('\r\n'));
// pacote para download
const zip = path.join(saida, 'download', 'graominer.zip');
fs.rmSync(zip, { force: true });
// zip com permissão de execução no minerar.sh (o zipfile do python guarda o modo do arquivo).
// Data fixa dentro do zip: o arquivo só muda quando algum arquivo do minerador muda de verdade,
// e não a cada publicação do site (quem confere a impressão digital do zip não leva alarme falso).
execFileSync('python3', ['-c', `
import zipfile, os, sys
z = zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED)
for f in sys.argv[2:]:
    i = zipfile.ZipInfo.from_file(f, os.path.basename(f)); i.compress_type = zipfile.ZIP_DEFLATED
    i.date_time = (2026, 12, 6, 0, 0, 0); i.external_attr = ((0o755 if f.endswith('.sh') else 0o644) | 0o100000) << 16
    z.writestr(i, open(f, 'rb').read())
z.close()`, zip, ...['graominer.cjs', 'minerar.bat', 'minerar.sh', 'LEIA-ME.txt', 'README.txt'].map((f) => path.join(pasta, f))]);
console.log(`site montado em ${saida} (versão ${versao}); minerador em ${pasta}`);
