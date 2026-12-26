# GRAO (Grão)

A mineable ERC-20 token on **Base**, with a fair launch: supply started at zero on 6 December 2026,
with no premine, no sale and no team allocation. Website: https://graocripto.com.br
(English: https://graocripto.com.br/en).

*Experimental project. GRAO has no backing and no promised price or return.*

## How it works

- **One block per clock minute** in which someone mines. A minute with nobody mining is not a block:
  the coin "sleeps" and the reward continues from where it stopped.
- **The reward is split** among everyone who mined that minute, in proportion to their work.
- **Proof of work:** `sha256(challenge[32] ‖ address[20] ‖ nonce[8 LE])` with at least `t` leading
  zero bits; a share is worth `2^(t − DIFIC_MIN)`. The server sets each miner's difficulty.
- **Minute challenge:** `sha256(secret | GRAO | minute | hash)` where `hash` is the last Base block with
  timestamp ≤ minute start − 12 s (since 2026-12-09 00:00 BRT; before that it was `sha256(secret | GRAO | minute)`).
  Nobody, not even the server, knows a challenge before that block exists. `sha256(secret)` is published in
  `/api/estado` → `regras.desafio.compromissoDoSegredo`; the secret is revealed when rotated. Per-minute data:
  `/api/desafios` (a minute marked `reserva` used the old formula because the chain did not answer in time).
- **Server limits:** minimum difficulty 16 bits; per-address `t` from its own history (~15 shares/min), returned
  by `/api/estado?conta=0x…`; 1–64 nonces per request; at most 5,000 shares per address per minute;
  shares for the previous minute accepted for 10 s (grace window); 120 requests per minute per IP. All of them
  are also returned in `/api/estado` → `regras`.
- **Emission:** total after block *n* = `10,000,000,000 × (1 − 2^(−n / 1,051,200))`. First block
  ≈ 6,594 GRAO, halving every 1,051,200 blocks (~2 years if every minute is mined), never above 10 billion.
- **Registration:** every hour, on the hour (currently) the server proposes to the contract a Merkle root of all balances
  and the hash of the latest block. Each proposal waits **500 blocks (~8 h 20 min)** before it becomes
  valid; during that time a watcher (`vigia/`) compares it with the server and a guardian key
  (which can only cancel proposals and suspend the publisher) cancels a wrong one.
- **The contract refuses** any registration with more blocks than minutes since launch, or with more
  GRAO than the curve allows. It has no mint function for the owner.
- **Withdrawal:** `sacar(account, total, proof)`, no minimum. An emergency page rebuilds the tree from
  the public list and withdraws even if the website is down.

Contract (verified on Basescan and Sourcify):
[`0x6c926f07d7f058ba22cc2b2b5ba8632f4b698ade`](https://basescan.org/address/0x6c926f07d7f058ba22cc2b2b5ba8632f4b698ade#code)

What the system does **not** guarantee is written plainly at https://graocripto.com.br/en/limitacoes.
In short: who earned what is decided by the server, not by the chain; what keeps it honest is that every
block, share and registration is public and can be re-checked by anyone (`/conferir` in the browser,
or `node grao-conferir.mjs` on your computer).

## Folders

The code and comments are in Portuguese (the project started in Brazil).

| Folder | What it is |
|---|---|
| `contrato/` | `Grao.sol` (Foundry + solady): curve, registration queue with the 500-block wait, withdrawals, payments with an optional burn / miner split. `antigo/` has the earlier, frozen contracts. |
| `servidor/` | Verification server (Node 20 + SQLite, `node:http`): per-minute challenge, share checking, blocks, registrations, withdrawal proofs, public API. |
| `comum/` | Shared code: curve, SHA-256 hasher, miner client, block hash, Merkle log and the independent verification (`conferir.js`). |
| `site-src/` | Website sources (`paginas/` Portuguese, `paginas-en/` English, `js/`, CSS) and the emergency withdrawal page. |
| `minerador/` | Desktop miner (`minerar.mjs` → `graominer.cjs`), Portuguese/English, for Windows, Linux and Mac. |
| `vigia/` | The watcher that compares every proposal with the server and cancels a wrong one. |
| `vigia-fora/` | The independent watcher that runs on GitHub ([GraoCripto/vigia](https://github.com/GraoCripto/vigia)), away from the server. |
| `scripts/` | `montar.mjs` builds the static site and the miner zip; `conferir.mjs` is the command-line verification. |
| `testes/` | Unit tests, cheating attempts, local-chain end-to-end tests and Playwright browser tests. |

## Running it (everything via Docker)

```bash
# contract libraries (not in git), then the contract tests
docker run --rm --user root -v "$PWD":/w -w /w/contrato --entrypoint forge ghcr.io/foundry-rs/foundry:stable install --no-git vectorized/solady@v0.1.27 foundry-rs/forge-std@v1.17.0
docker run --rm --user root -v "$PWD":/w -w /w/contrato --entrypoint forge ghcr.io/foundry-rs/foundry:stable test

# dependencies, website and miner
docker run --rm -v "$PWD":/w -w /w node:20 sh -c 'npm ci && node scripts/montar.mjs'
docker run --rm -v "$PWD":/w -w /w/servidor node:20 npm ci

# server (variables: see servidor/src/config.js; never commit the .env)
docker run -d --name grao-servidor --network host -v "$PWD":/w -w /w/servidor --env-file servidor/.env node:20 node src/index.js
```

Every push and pull request runs `.github/workflows/testes.yml`: contract tests, a byte-by-byte check that the
contract on Base is this code (`testes/contrato-na-rede.mjs`), the site build and end-to-end tests on a local
chain. Any of them can be run alone, e.g. `sh testes/rodar-reinicio.sh`.

End-to-end test on a local chain: start `anvil` (Foundry image, `--host 127.0.0.1`), deploy the
contract with `forge create`, start the server with `RPC_URL=http://127.0.0.1:8545 CHAIN_ID=31337
PUBLICAR_A_CADA_MIN=2`, then run `testes/trapacas.mjs`, `testes/navegador.mjs`
(image `mcr.microsoft.com/playwright:v1.62.1-jammy`) and `testes/cadeia.mjs`. The private keys
inside the tests are Anvil's public default test keys.

## Mining

- Browser: https://graocripto.com.br/en/minerar
- Desktop: download https://graocripto.com.br/download/graominer.zip, install Node.js 18+, then
  `minerar.bat` (Windows) or `./minerar.sh` (Linux/Mac). The miner only needs your public address;
  it never asks for a password, private key or seed phrase.

Discussion: https://bitcointalk.org/index.php?topic=5601985

## License

MIT — see `LICENSE`.
