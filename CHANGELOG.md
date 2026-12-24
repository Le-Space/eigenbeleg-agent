# Changelog

All notable changes to Eigenbeleg (the API, the web UI, the agent and the CLI,
one image). The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/). Each pull request adds its entry
under "Unreleased"; a release (`release.yml`, [docs/deploy.md](docs/deploy.md#releases))
dates that section and deploys it.

## [Unreleased]

### Added

- **Sale notices.** With Telegram (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`) or `ALERT_MAIL_TO` set, the operator hears of each paid request: the route, the chain and network of the documents, the document, the payment's network and the price, and which API answered (`SALES_INSTANCE`: normal or confidential). Once a day comes the number of free previews per chain and network, counted in memory only. Never a customer's address, period, name, body, e-mail, IP or transaction; a notice never delays or fails a request. The privacy policy names Telegram (section 6). `deploy/set-secret.sh` puts secrets into the host's `.env`, typed hidden.

### Fixed

- **USDFC on the ENS name** (#203). The records the instance expects on its ENS name (`/ens.json`, `scripts/ens-records.js`) name Filecoin's dollar `eip155:314/USDFC`, as the 402 asks for it, not USDC.
- **The texts name the four networks the API takes.** `/llms.txt` (the price line marks USDFC on Filecoin; how to sign on Hedera, and on Base and Filecoin by name; `@x402/hedera` among the clients; the sale notice in the privacy line), the ERC-8004 registration file's description (USDFC on Filecoin), the web UI's text for agents and the README (Hedera mainnet and its ledger, ERC-8004 agent 58215, prices).

## [0.3.2] – 2026-12-24

### Added

- **The relayers' gas is watched.** The API reads the EVM relayer's balance on Base, Ethereum and Filecoin at the start and every 15 minutes. Below a warning line the operator hears of it by Telegram (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, the bot Le Space Credits uses) or mail (`ALERT_MAIL_TO`); below a pause line the network leaves the 402 and a payment on it gets 503 before it is verified, so a dry relayer is never asked to settle; refilled, it is offered again. `GET /health` shows each relayer's balance (`RELAYER_*` in [docs/deploy.md](docs/deploy.md)).
- **An empty request gets the 402** (#200). `POST /eigenbeleg` without a body and without a payment, and `GET /eigenbeleg`, answer with the offer and what to send, for catalogues such as x402scan; everything else is checked before the 402 as before.

### Fixed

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

