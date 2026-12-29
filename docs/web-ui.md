# Web UI: everything in the browser

Back to the [README](../README.md).

Status: built in `apps/web` (issue #5, 6 Nov 2026). Replaces the first version,
which sent the request to the API and paid 0.10 USDC with a NEAR browser wallet
(x402); that version is in the git history up to `a103ca0`, and its payment flow
lives on in the API for agents ([delegate-actions.md](delegate-actions.md)).

## Using it

For people, free: the page does **everything in your browser**. It reads the chain from the public data sources itself, fetches the EUR rates, and draws the self-issued receipts, the account statement and the CSV on your device, with the same code the API runs ([`@eigenbeleg/pipeline`](../packages/pipeline)). Nothing goes to a server of ours: not your name, not your address, not your blockchain addresses. It installs as an app (PWA) and runs from any static host. Plan: [#5](https://github.com/Le-Space/eigenbeleg-agent/issues/5); the concept follows below.

1. Open **https://eigenbeleg.le-space.de/ui/**. You see what the page makes (an example self-issued receipt), the form, and below it *Für Agenten* with the price and a prompt to brief an agent; the footer links the guide, `/llms.txt`, the data sources and the source code. German, or English if your browser is set to another language; **English** / **Deutsch** at the top right switches (the PDFs stay German). *Welche Dienste Ihr Browser dabei fragt* lists every host the page will ask and what each learns.

   Locally instead:
   ```bash
   npm run web:build
   ```
   ```bash
   PAYWALL=none npm run api
   ```
   then open http://127.0.0.1:4402/ui/ (the API only serves the files here).
2. Choose the chain and network of **your** payments, enter your addresses and a month or a range, pick the documents (**Eigenbelege**, **Kontoauszug** or **Beide**), and fill in name and postal address (they are printed on the documents and stay in the page; tick *merken* to keep them on this device, and the other *merken* keeps chain, network and addresses). The empty address field shows an example in the chosen chain's own format (`akash1…`, `0x…` and `f410f…` for Filecoin Pay, `bc1q…`), made up, one map per chain id in `apps/web/src/address-example.js`. A missing chain: [CONTRIBUTING.md](../CONTRIBUTING.md) or eigenbeleg@le-space.de.

   **Monero** ([#148](https://github.com/Le-Space/eigenbeleg-agent/issues/148)): Monero hides amounts and parties on its chain, so nothing is read by the address. Export your wallet's history – in the Monero GUI from its history as CSV, in the CLI with `export_transfers all output=history.csv` – and choose the file under *Verlauf (CSV) der Wallet*; one address per statement. The page reads the file in the browser; it is not sent and not kept, and only the rate services are asked (XMR). You get the Kontoauszug of the month and the CSV. With the CLI's export the statement reconciles against the wallet's own balance; with the GUI's, which has none, the balances are the bookings summed, and the statement says so. With the CLI: `npm run local -- --chain monero --address 4… --history history.csv --month 2026-11 …`.
3. Click **Lesen und erstellen**. The first time, the page loads its PDF code and fonts (about 1.6 MB, then cached). You see how many self-issued receipts it made and their numbers, the positions, the EUR total, the quantities and, per address, the account statement's opening and closing balance (✓ when reconciled with the chain).
4. Download **Eigenbelege (PDF/A, n)**, **Kontoauszug <address> (PDF/A)** per address, and **Alle Bewegungen (CSV)**.

Which hosts your browser asks, and the keys of your own for Ethereum, Base and NearBlocks: [privacy.md](privacy.md#what-your-browser-asks).

### The start page and the app

The address without a hash is the start page: what the page makes in a sentence, a sample statement (made-up data), a button *App starten* (also in the header), a link per chain, and everything else folded: what an Eigenbeleg is, how it works, the part for agents, help and support, the terms and the privacy policy. One sentence of the help stays out of its fold, so that it is read without a click: "Le Space never asks for a seed phrase, a passkey, a private key or a token".

The app is the form and its result, at `#erstellen`. A link that names a chain (below) and the installed app open it directly; the signet in the header leads back to the start page (`#start`). A link to a folded part (`#agents`, `#agb`, `#datenschutz`, `#sources`, …) shows the start page with that part open. Both are one document; `view()` in `apps/web/src/main.js` shows one or the other, and the form keeps what was typed.

### A link per chain

`?chain=<id>` opens the app with that chain chosen and the choice folded into one line, *Blockchain Filecoin Pay – choose another chain* ([#162](https://github.com/Le-Space/eigenbeleg-agent/issues/162)), e.g. for a chain's docs or community:

- https://eigenbeleg.le-space.de/ui/?chain=filecoin-pay (German)
- https://eigenbeleg.le-space.de/ui/?lang=en&chain=filecoin-pay (English)

The id is the building block's, the chain select's value, in lower case: `near`, `akash`, `nyx`, `filecoin`, `filecoin-pay`, `aleph`, `doichain`, `bitcoin`, `hedera`, `solana`, `monero`, `ethereum`, `base`. No tickers: `FIL` would be Filecoin (FIL and USDFC transfers) or Filecoin Pay (USDFC in the payment contract). An id the page does not know is ignored and every chain is offered. The link's chain wins over the one this device remembers; that chain's remembered addresses are filled in. Choosing another chain writes it into the address, and DE | EN keep it. `https://eigenbeleg.le-space.de/?lang=en&chain=…` arrives at `/ui/` with both (`uiQuery` in `apps/api/src/app.js`; other parameters are dropped). The parameter is a query, not a hash, because the hash belongs to `#agb`, `#datenschutz` and the jump bar; a static host or an IPFS gateway serves it without a rewrite. The server learns only which chain was linked, and logs no query.

For development, `npm run web:dev` serves the page with hot reload. Build settings: `VITE_AKASH_INDEXER` (the Akash proxy's URL), `VITE_PUBLIC_URL` (for the share cards on a static host).

**The film.** Where the build finds a chain's film in `apps/web/public/films` (its README names the files), the sample sheet carries a button *Film: <chain> in 90 Sekunden*; a click opens the sheet into a player (a `<dialog>`, as a view transition where the browser has one and the reader did not ask for less motion), with captions in the page's language. A film exists per chain and language, so the page offers one only in a language it has. Nothing of a film is loaded before the click, it comes from the page's own origin, and the service worker neither precaches nor caches it. Without a film the button stays hidden.

## Goal

People get their Eigenbelege, Kontoauszüge and the CSV **without giving a
server of ours anything**: not their name, not their postal address, not their
blockchain addresses. The page reads the chain, values in EUR and draws the
documents on their device. It is free, installs as an app (PWA), and runs from
any static host.

Agents keep the paid API (x402). Both run **the same code**:
`@eigenbeleg/pipeline` checks the request, reads, values and draws, in Node for
the API and in the browser for the page. Nothing is written twice; the plan to
share these building blocks with Le Space Belege as well is #6.

## User flow

1. **Angaben:** chain and network of the payments, own addresses (up to ten),
   a month or a range (finished days, at most 92), which kinds go on the
   Eigenbeleg, which documents (Eigenbelege, Kontoauszug, both), the first
   numbers (optional), name and postal address of the issuer. *Name und
   Anschrift auf diesem Gerät merken* keeps those two in `localStorage`, only
   when ticked; unticking deletes them. The same for chain, network and the
   addresses with their own *merken*. A note under the addresses says where a
   missing chain goes: a pull request ([CONTRIBUTING.md](../CONTRIBUTING.md))
   or eigenbeleg@le-space.de. For Ethereum, Base and Solana, *Weitere Token*
   takes contracts (a mint on Solana) of tokens the address only received, one
   per line, up to 50: they become the request's `tokens`
   ([#93](https://github.com/Le-Space/eigenbeleg-agent/issues/93)). A token the
   address sent on is on the Kontoauszug without it.
2. **Lesen und erstellen:** the page runs `parseRequest` (the API's check: a
   wrong address or period is said here, before anything is read) and then
   `generate`, loaded on this first click with its PDF code and fonts.
3. **Ergebnis:** the summary (Eigenbeleg numbers, positions, total, quantities,
   per address opening → closing balance, ✓ when reconciled with the chain) and
   the downloads: first all files as one ZIP, whose first entry is `HINWEIS.txt` (`NOTICE.txt` for English documents) with the test phase's notice, the period, the number of addresses, the time, the build and the terms, never an address, an amount or a name; then Eigenbelege (PDF/A), Kontoauszug per address (PDF/A), CSV.

German by default, English for a browser set to another language, a switch in
the header (kept in `localStorage` only when clicked). The documents are German
unless *Sprache der Dokumente* / *Language of the documents* says English.

## What the browser asks

`dataSources()` in the pipeline lists every host and what it learns; the page
shows the list under *Welche Dienste Ihr Browser dabei fragt*, and the build
makes the Content-Security-Policy's `connect-src` from it, so the page can reach
no other host. A test holds the list against every URL in the packages.

| Host | For | Learns besides the IP |
|---|---|---|
| api.nearblocks.io, api-testnet.nearblocks.io | NEAR transactions | the addresses |
| archival-rpc.mainnet/testnet.fastnear.com | NEAR balances (Kontoauszug) | the addresses |
| akash-rpc / akash-rest.publicnode.com | Akash transactions, balances, deployments and burn-mint requests (what a top-up or a swap back gave) | the addresses |
| the Akash proxy (`VITE_AKASH_INDEXER`) | older Akash history and block times (Akash Console indexer) | the addresses |
| filfox.info | Filecoin; asked for Filecoin Pay too when Blockscout does not answer | the addresses |
| api.goldsky.com | Filecoin Pay: settlements and balance (the makers' index) | the addresses |
| filecoin.blockscout.com | Filecoin Pay: what was paid in and taken out | the addresses |
| api2.aleph.im | Aleph Cloud credits | the addresses |
| the ElectrumX servers at *.doi.works (WebSocket) | Doichain transactions and balances | the addresses |
| mempool.space | Bitcoin transactions and balances (Esplora API) | the addresses |
| mainnet.mirrornode.hedera.com, testnet.mirrornode.hedera.com | Hedera transactions and balances (the public Mirror Node) | the account ids |
| api.mainnet-beta.solana.com | Solana transactions, balances and token accounts (the public JSON-RPC node) | the addresses |
| rpc.nymtech.net, api.nymtech.net | Nym's Nyx transactions and balances (Nym's own nodes; the node keeps only the recent part of the chain) | the addresses |
| rpc.nyx.nodes.guru, api.nyx.nodes.guru | Nym's Nyx, only for a period older than Nym's node keeps (Nodes Guru, the whole chain) | the addresses |
| eth-mainnet.g.alchemy.com, base-mainnet.g.alchemy.com | Ethereum and Base, only with the person's own Alchemy key ([#25](https://github.com/Le-Space/eigenbeleg-agent/issues/25)) | the addresses, and the key |
| data-api.ecb.europa.eu | EUR per USD (Aleph credits); EUR in the documents' currency when it is not EUR | the currency only |
| www.cbr.ru | EUR in RUB, for documents in RUB (Bank of Russia) | the currency only |
| api.coingecko.com, api.kraken.com | EUR rates (CoinGecko's price at 00:00 UTC, else Kraken's VWAP of the day; `@le-space/rates`) | the currency only |

All of these send `Access-Control-Allow-Origin` (checked 6 Nov 2026), except the
Akash Console indexer; for it, [`deploy/akash-proxy`](../deploy/akash-proxy) is a
Cloudflare Worker that forwards only the two read paths, answers only our
origins and keeps nothing. Without it, Akash is read as far back as the public
node keeps it.

Rate limits are per user now (each browser its own IP). The NEAR readers retry
a 429, a 5xx and a failed fetch with backoff; in a browser a rate-limited
answer without CORS headers arrives as a failed fetch. Very busy NEAR accounts
(thousands of transactions a day) can still hit NearBlocks' free limit; the page
says so.

## Build and serving

- `apps/web`: Vite, plain JS, `base: './'`, so the same `dist/` runs at `/ui/` on
  the API host, on a static host and on an IPFS path gateway.
- The page loads about 135 kB of script (the Ethereum and Base reader is in it since #25); the readers, pdf-lib and fontkit (about 1.2 MB)
  and the fonts (DejaVu 1.7 MB, Noto Sans Arabic 0.2 MB) load on the first
  *Lesen und erstellen*.
- **Ethereum and Base** (#25) are in the chain list but greyed out until the
  person enters their own Alchemy key under *Ethereum und Base*. The key is read
  from the field on each run and handed to the pipeline as a dependency
  (`blocksFor({ alchemyKey })`, `generate(req, { alchemyKey })`), never put in the
  request body, and kept in `localStorage` only with its own *merken*. It goes
  from the browser to Alchemy only; the privacy policy says so.
- **A NearBlocks key of the person's own** (#5), the same way, under *NEAR:
  eigener NearBlocks-Schlüssel* (shown for NEAR only): `generate(req,
  { nearblocksKey })` puts it in the `Authorization` header of the NearBlocks
  requests (NearBlocks allows that header for browsers), for a month beyond
  the free limit per IP.
- `@le-space/pdf` (under `@le-space/eigenbeleg`) takes its fonts and sRGB
  profile through `#load-asset`: files in Node, `fetch` in the browser
  (package.json `imports`, condition `browser`; Vite copies the files next to
  the page with `?url`). The fonts are fetched from the page's own origin, so
  the CSP needs no further host.
- CSP: `default-src 'self'; script-src 'self'; connect-src 'self' <data sources>;
  worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none';
  form-action 'none'` – as `<meta>` in `index.html` and as `dist/csp.txt`, which
  the API sends as a header with `frame-ancestors 'none'`.
- PWA as in Le Space Belege: `manifest.webmanifest`, the signet as icons (192,
  512, maskable 512), `sw.js` caching only the page's own files, never a data
  source's answer. On install it loads every file of the build (about 3.3 MB: the
  page, the PDF code, the fonts; the build writes the list and a cache name from
  the files' hash into `sw.js`), so the installed app starts and draws documents
  offline; reading a chain still needs the network. A new version takes over
  once the page's tabs are closed or reloaded.
- Legal: the privacy policy is in the page (`#datenschutz`, folded; German and
  English in the markup, written for what this page does: served from our
  server without access logs, the data sources, localStorage, the API). The
  Impressum is the one on le-space.de (`#impressum` / `#imprint` open it there),
  so no second copy has to be kept current.
- The API serves `dist/` at `/ui/` (`GET /` sends browsers there) and the share
  cards; `__PUBLIC_URL__` in the share tags is the API's origin, or
  `VITE_PUBLIC_URL` at build time for a static host.

## Tests

- `packages/pipeline/test/browser.test.js`: a recorded NEAR day runs in Node and
  in Chromium (Vite, Playwright); summary, both PDFs and the CSV are byte for
  byte the same.
- `packages/pipeline/test/sources.test.js`: the listed data sources are exactly
  the hosts the packages fetch from.
- `apps/web/test/web.test.js`: the form becomes the request the API would check;
  no wallet, no x402, no call to an API route in the page's code; German and
  English have the same texts.
- `apps/web/test/chain-link.test.js`: a link per chain in Chromium: chosen and
  folded, another chain choosable, the address and DE | EN following it, a
  ticker or unknown id ignored, the remembered chain overridden.
- `deploy/akash-proxy/test/worker.test.js`: the proxy's paths, origins and
  rate limit.

## Out of scope

- Reading Belege's books or wallets; sharing the building blocks with Belege is
  #6.
- A proxy that reads NearBlocks with our key for everyone (open question 3 in
  #5); the page takes the person's own key instead.
- Paying the API from the page so that our server reads Alchemy for the user:
  that would send the addresses and the payer to our server, which the page
  avoids by design (#25).
