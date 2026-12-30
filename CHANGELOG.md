# Changelog

All notable changes to Eigenbeleg (the API, the web UI, the agent and the CLI,
one image). The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/). Each pull request adds its entry
under "Unreleased"; a release (`release.yml`, [docs/deploy.md](docs/deploy.md#releases))
dates that section and deploys it.

## [Unreleased]

## [0.5.0] – 2026-12-30

### Added

- **Base through Coinbase's facilitator, for a listing in the x402 Bazaar: built, and off until configured.** With `CDP_API_KEY_ID` and `CDP_API_KEY_SECRET` an instance has Coinbase's hosted facilitator verify and settle its payments on Base (`eip155:8453`), and only those; Coinbase's catalogue (shown at agentic.market) lists `POST /eigenbeleg` after the first payment it settles. Coinbase then sees every payment on Base (the signed authorization, the route's URL and description, never the request's body), screens the two addresses and may decline a payment, which charges nothing. While the key is set this server's relayer does not settle on Base at all, so a declined payment is never settled here instead; NEAR, Hedera, Ethereum and Filecoin are untouched. Base then stands first in the 402 (Coinbase's validator judged the route by its first offer when tried on 28 December 2026). Without the key nothing changes. The requests are signed with `node:crypto`; no new dependency. `GET /` names the facilitator for Base, `/llms.txt` says who settles and that Coinbase screens, [docs/deploy.md](docs/deploy.md#being-found) has the details.

### Changed

- **What a catalogue reads of `POST /eigenbeleg`.** The route's description in the 402 names the provider and says what comes back and that it is paid per request (458 characters; Coinbase takes 500), and with `PUBLIC_URL` the 402 names the instance's icon (`resource.iconUrl`). The schema's description of `control` now describes the proof instead of telling the reader what to do: a catalogue keeps out text that reads as an instruction to an agent, and a test holds every description to that.
- **The privacy policy names Coinbase's facilitator** as a recipient of a payment on Base, where an instance uses it: what it gets (the signed payment, the route's address and description), that it screens the two addresses and may decline, and that it never gets the request. The policy is dated 28 December 2026, also in `docs/privacy.md`.
- **`/llms.txt` and the page no longer say that "this API's relayer" pays the gas on every network**: on Hedera the facilitator does, and on Base either the relayer or, where switched on, Coinbase's facilitator. The payer pays none, as before.

### Fixed

- **Akash: a top-up the chain cancelled comes back on the Kontoauszug, and ACT swapped back books its AKT** (`@le-space/chains` 0.20.0, [belege#1289](https://github.com/Le-Space/belege/pull/1289)). A top-up (AKT for ACT) or a swap back has two steps: the transaction hands the coins to Akash's burn-mint module, and a later block's end mints the other coin – or cancels the request and pays the coins back. That second step is no transaction, so a cancelled top-up read as AKT gone, the AKT paid back and the AKT paid out for ACT were on no statement, and the opening balance derived from the chain's balance was off by their sum. The module's own ledger is now read from the node's state, at the REST node Akash already asks (PublicNode; no new host, and it answers a browser, so the web UI has it too). A cancelled top-up is a transfer to the module and a transfer back; an executed one is a swap, no longer a transfer, so `includeKinds: ["transfer"]` no longer puts it on an Eigenbeleg; ACT swapped back is the AKT it gave. A node without that ledger leaves the entries as the transactions tell them. With it comes `@le-space/rates` 0.15.0, which chains 0.20.0 asks for.

## [0.4.0] – 2026-12-27

### Added

- **The API as an MCP server** (`POST /mcp`, where `MCP_ENABLED=1`; off by default). An agent that works through tools adds one address and has `preview`, `challenge`, `chains` and `offer`, free, and `buy`, paid with x402: called without a payment, `buy` answers with the route's offer as a tool error (x402's MCP transport, as `@x402/mcp` speaks it); called again with the payment in `_meta["x402/payment"]`, it answers with the summary, every file as an embedded resource (the invoice too, where one is issued) and the settlement in `_meta["x402/payment-response"]`. Every tool is one of the API's own routes, asked for the caller: the same checks before a price is named, the same limits per IP, the same paywall, settlement and invoice; a failed read charges nothing. Stateless Streamable HTTP, no session, no dependency added to the server; the tests speak to it with the official MCP client and pay with x402's MCP client. Where it is on, the ERC-8004 registration file names the service `MCP`, and `GET /` and `/llms.txt` name the endpoint. Subscriptions, the invoice route and the test route stay HTTP only. [docs/mcp.md](docs/mcp.md).
- **Bitcoin over Lightning: built, and switched off.** The paywall can take x402 `exact` on `lnbtc` (the spec at x402-foundation/x402 commit `6fe0d4bf`) beside USDC, with this server as its own facilitator: a fresh BOLT11 invoice per 402 whose description hash ties it to the request (JCS, `http:1`), every check of the spec on the invoice and the preimage done locally, a replay store in `PAYMENTS_DIR/lnbtc`, and a payment whose read failed stays redeemable for its request for 7 days. The price is the published USD price in satoshis at Kraken's BTC/USD rate of the moment (kept 60 seconds at most), rounded up; without a rate, or while the node creates no invoice, the offer is left out of the 402. The receiver is a node on another machine, reached with a credential that only creates invoices (`packages/ln-pay`: phoenixd's limited-access password). **No instance offers it:** it needs `LN_INVOICE_URL`, `LN_INVOICE_PASSWORD` and `LN_PAYTO`, a production build refuses to start with any `LN_*` setting, and without them the 402 and every served text are what they were. The terms, the privacy policy, `/llms.txt`, `/openapi.json` and the page do not name it; [docs/x402.md](docs/x402.md#bitcoin-over-lightning-built-switched-off) describes it for developers.

### Changed

- **What directories show about the agent.** The ERC-8004 registration file's description no longer says "German bookkeeping" and no longer carries the test phase's notice: it says what is sold, to whom, how it is paid and what is kept, and sends the reader to `/llms.txt` "for the terms and the notes to pass on to the person". The test phase is told where it was and where a buyer meets it: in `/llms.txt`, `GET /`, every preview and paid answer, and every mail. The file now names `supportedTrust: ["reputation"]` (a customer may rate a request in the ERC's Reputation Registry; no validator is claimed), and `tags` and `categories`, which 8004scan reads. `/openapi.json`'s description starts with what the API delivers, in one sentence, which is what x402scan shows as the entry's text. A registry reads the file again only when it is asked to or the entry's `agentURI` is set again.

## [0.3.7] – 2026-12-26

### Added

- **An invoice for every paid request** (#124). An instance set up for it (`INVOICE_KEY` and the seller's details, `INVOICE_SELLER_*`) issues an e-invoice once an x402 payment is settled, for a single request and for a subscription: ZUGFeRD / Factur-X, a PDF/A-3b page with the EN 16931 XML embedded, built with `@le-space/einvoice` and `@le-space/pdf`. It names the seller with its tax details, the payer as the buyer, a consecutive number (`EBA-<year>-<six digits>`), the day, the service and its period, net, 19% VAT and gross in EUR, the paid token amount with the day's rate and its source, the network and the transaction hash, and that it is paid. The JSON answer carries it as `invoice`, the ZIP as one more file, the mail as one more attachment; every paid answer names it in the headers `X-Eigenbeleg-Invoice` and `X-Eigenbeleg-Invoice-Url`. `GET /invoice/<transaction hash>?key=…` gives it again, free: the key is in the paid answer only, the hash alone opens nothing, an unknown hash and a wrong key get the same 404, 10 tries per minute per IP, no listing. The number is taken only after the settlement, by an exclusive file link, so it is consecutive across restarts and under concurrent payments, and the preview, the test route, a refused request and a failed settlement use none. `payer.country` (ISO 3166-1 alpha-2) names the buyer's country where the address is not in Germany. Payments of the operator's own agent (`INVOICE_OWN_PAYERS`) get no invoice. CI checks sample invoices with the KoSIT validator (EN 16931) and veraPDF (PDF/A-3b).

### Changed

- **What is stored: the invoice of a paid request** (#124). An instance that issues invoices keeps each one for eight years (§ 14b UStG, § 147 AO), encrypted like a subscription: number, date, the payer's name and postal address, service, chain and period, amounts, network and transaction hash, and a hash of the key. The addresses, the documents, the e-mail address and the paying account are not kept. The privacy policy (§ 6), the terms of business (§ 5), `GET /`, `/llms.txt`, `/openapi.json`, the ERC-8004 registration and [docs/privacy.md](docs/privacy.md) say so, and say "invoice on request" and "nothing is stored" only on an instance without invoices; the page shows the text that holds for the instance that serves it.

## [0.3.6] – 2026-12-26

### Changed

- **The page's first screen says what is free and what is paid, and that the code is open.** "Free, no account" stood beside the link to the paid API; it now reads "The app is free, no account", the link "For agents: through the API, paid per request", and a fourth point names the licence, _Open source (AGPL-3.0)_, with a link to the source.

## [0.3.5] – 2026-12-26

### Added

- **Where agents find this API, on the page.** The web UI shows a block of tiles, one per agent directory the API is listed in: each ERC-8004 entry on 8004scan (Ethereum, Base), the ENS name, the NEAR AI Agent Market listing and x402scan. The server builds it per request from the ERC-8004 registration file (`apps/api/src/directories.js`), so page and file cannot drift; a test compares the two. New `X402SCAN_URL` names the x402scan page as a service in the registration file.

### Changed

- **ERC-8004 on Base.** The README and [docs/registries.md](docs/registries.md) name the agent's second entry, agent 1242701 on Base, next to 58215 on Ethereum; how two accidental duplicates were retired; and that the API is listed on x402scan.

## [0.3.4] – 2026-12-26

### Added

- **Proof of control on the account statement** (#145). Chain data is public, so anyone can order a statement for any account. A Kontoauszug now says whether control of the account was shown. `POST /eigenbeleg/challenge` (free, for the body that is to be paid) gives one challenge per address. It names this host, the account, chain, period and holder, and holds ten minutes. Its nonce carries an HMAC under `CONTROL_SECRET`, so nothing is stored. `POST /eigenbeleg` takes the signed challenge as `control` and checks it before the 402. The standards are EIP-191 on Ethereum and Base, NEP-413 with a full-access key on NEAR, `hedera_signMessage` on Hedera, and BIP-322 or BIP-137 on Bitcoin. A refused proof is a 400 `control-*` and costs nothing. The statement prints when and by which standard control was shown, with the public key, the challenge's hash and a QR code of challenge and signature. Without a proof it says "nicht nachgewiesen". The check is `@le-space/control` 0.1.0. The proof is not offered in the preview or in a subscription. The privacy policy (dated 26 December 2026), `llms.txt`, OpenAPI and the docs say what is processed. No new outbound host.

### Changed

- **Payments to contracts on NEAR, Ethereum and Base go through the contract heuristic** (#116, `@le-space/classify` 0.1.0). These are outgoing payments that went to a contract for good and brought nothing back. They are candidates for consumption and get an Eigenbeleg by default. Own transfers, swaps, wraps, deposits, refunds and known routers or bridges get none. A known service (ENS) is named. Every CSV line and every Eigenbeleg gives its reason. Whether a recipient holds code is asked through Alchemy or the FastNEAR RPC, which the blocks already use. With no candidate, the paid route answers 422 `no-eigenbeleg-in-period` before settlement. `includeKinds: ["transfer"]` or `["call"]` works as before, and other chains are unchanged.
- **A new look for statements** (`@le-space/eigenbeleg` 0.23.0). A Kontoauszug's and a Verbrauchsauszug's values show the currency's own decimals, two for the euro, instead of four. A value that would round to nothing reads `< 0,01`. Title, rules and section headings are night blue on every document. The rate, the annex of network fees and the CSV keep their digits.
- **`@le-space/chains` 0.19.0** (with `@le-space/rates` 0.14.0). NEAR's archival RPC now gets the `FASTNEAR_API_KEY` that the server already passes. A `Retry-After` from the RPC is honoured. `CHAINS_VERSION` and `GET /blocks` say 0.19.0.

## [0.3.3] – 2026-12-24

### Added

- **Sale notices.** With Telegram (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`) or `ALERT_MAIL_TO` set, the operator hears of each paid request: the route, the chain and network of the documents, the document, the payment's network and the price, and which API answered (`SALES_INSTANCE`: normal or confidential). Once a day comes the number of free previews per chain and network, counted in memory only. Never a customer's address, period, name, body, e-mail, IP or transaction; a notice never delays or fails a request. The privacy policy names Telegram (section 6). `deploy/set-secret.sh` puts secrets into the host's `.env`, typed hidden.

### Fixed

- **USDFC on the ENS name** (#203). The records the instance expects on its ENS name (`/ens.json`, `scripts/ens-records.js`) name Filecoin's dollar `eip155:314/USDFC`, as the 402 asks for it, not USDC.

## [0.3.2] – 2026-12-24

### Added

- **The relayers' gas is watched.** The API reads the EVM relayer's balance on Base, Ethereum and Filecoin at the start and every 15 minutes. Below a warning line the operator hears of it by Telegram (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, the bot Le Space Credits uses) or mail (`ALERT_MAIL_TO`); below a pause line the network leaves the 402 and a payment on it gets 503 before it is verified, so a dry relayer is never asked to settle; refilled, it is offered again. `GET /health` shows each relayer's balance (`RELAYER_*` in [docs/deploy.md](docs/deploy.md)).
- **An empty request gets the 402** (#200). `POST /eigenbeleg` without a body and without a payment, and `GET /eigenbeleg`, answer with the offer and what to send, for catalogues such as x402scan; everything else is checked before the 402 as before.
- **`FASTNEAR_API_KEY` and `NEAR_ARCHIVAL_RPC_URL`** (#199) for NEAR's archival RPC, in the API and the CLI (`--fastnear-key`). The key goes only to a FastNEAR host, in the `authorization` header, never in a URL; another archival RPC can be named instead. `.env.example` and `docs/deploy.md` name both. The key reaches the RPC from 0.3.4 on, with `@le-space/chains` 0.19.0.

### Fixed

- **The privacy policy names who provides our server** (#198): Hetzner Online GmbH in Germany, as a processor under Art. 28 GDPR, for the page, the API and the market agent; the data stays in Germany. The policy is dated 24 December 2026, also in `docs/privacy.md`.
- **What a settlement on Filecoin costs** in [docs/x402.md](docs/x402.md): about 0.0001 to 0.001 FIL, not a few millionths.

## [0.3.1] – 2026-12-24

### Added

- **Build provenance and secret scanning.** `deploy.yml` (release images, `:stable`) and `image.yml` (`:main`) attest every image they push with a signed SLSA build provenance (`actions/attest-build-provenance`); `gh attestation verify oci://ghcr.io/le-space/eigenbeleg-agent:vX.Y.Z --owner Le-Space` checks it, and [docs/deploy.md](docs/deploy.md#which-code-is-live) shows how `GET /`, the tag, the image digest and the attestation fit together. `secrets.yml` runs gitleaks over the whole history on every pull request and push to `main`.
- **`EVM_RELAYER_ALCHEMY_KEY`.** The relayer that settles USDC payments on Base and Ethereum can use an RPC key of its own instead of `ALCHEMY_KEY`; `EVM_RPC_EIP155_*` still comes first ([.env.example](.env.example), [docs/deploy.md](docs/deploy.md)).

### Fixed

- **Failed payments answer with a fixed text.** A payment that cannot be verified or settled now says so in one fixed sentence with a reason code; the details go only to the server log. Configured keys are kept out of the log and out of error answers.

### Changed

- **Only a release goes live** (#71). A merge to `main` still publishes `ghcr.io/le-space/eigenbeleg-agent:main`, but the server now runs `:stable`, which only a release moves. `release.yml`, started by hand with `patch` / `minor` / `major` (or a version), runs the tests, raises the version of `apps/*` (API, page, agent, CLI) together, dates this changelog, tags `vX.Y.Z`, creates the GitHub release and calls `deploy.yml`: the image `:vX.Y.Z`, and `:stable` moved to it. `deploy.yml` by hand from an older tag is the way back. `deploy/compose.yaml` runs `:stable` for both `eigenbeleg` and `eigenbeleg-market`; `EIGENBELEG_TAG` holds a version.

## [0.3.0] – 2026-12-08

Tagged by hand; production followed `main`, so this tag marked a state and deployed nothing.

### Added

- Chains read: Doichain (#84, #96, #98), Bitcoin by address and, on the page and the CLI, by xpub/zpub (#90, #99), every token of an Ethereum or Base address on the Kontoauszug (#102), Hedera accounts (#128), Monero from the wallet's own export (#150), Solana with SPL tokens (#154).
- Documents in another currency than EUR (#85–#88) and in English on request (#107, #108); the monthly consumption Eigenbeleg for Aleph, Filecoin Pay and Akash (#116, #118, #119); every file in one ZIP with HINWEIS.txt / NOTICE.txt first (#123).
- Bookkeeping for agents on Hedera: x402 payments, a public ledger on HCS, an ENS name (#127, #129, #134).
- DE | EN header, one address per language, the support button (#100, #125, #126).

### Changed

- Prices per document, lowered to 0.005 USDC per request (#112, #113); payments in DOI switched off until further notice (#114).
- Eigenbelege only for consumption by default (#116); network fees as one collective line on the statement (#122).
- Terms in force from 23 November 2026; the test phase stated everywhere (#101, #104).

## [0.2.0] – 2026-11-21

Tagged by hand; production followed `main`, so this tag marked a state and deployed nothing.

### Added

- Payment in DOI (Doichain) beside USDC: an `onchain` offer in the 402, an address per request from an extended public key, and the agent client paying with `--pay doi`, `--pay qr` and `--resume` (#74, #78, #80, #82).
- NEAR: a swap at a DEX gets an Eigenbeleg (#77).
- Statements with a diagram of the balance or the consumption per day (#68, #69); the chain's mark on the documents with `logo: true` (#73).
- The API says which version and commit answers (#70).

