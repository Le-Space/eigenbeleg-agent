# Deploy

Back to the [README](../README.md).

The API (and the web UI it serves) runs as one container with a read-only root filesystem. The host needs no git checkout and builds nothing: it runs the release image `ghcr.io/le-space/eigenbeleg-agent:stable`, which only a release moves ([Releases](#releases) below), and Watchtower on the host picks up a new release within 5 minutes. A merge to `main` deploys nothing: after the tests on `main` pass, [`image.yml`](../.github/workflows/image.yml) publishes `:main` (and a tag per commit), to try the merged state before it is released. The page's Akash proxy URL is baked in at build time from the repository variable `AKASH_INDEXER` (Settings → Variables; the Worker's URL once [`deploy/akash-proxy`](../deploy/akash-proxy) is deployed); unset, the page reads Akash without the Console indexer.

Once, on the host, in a folder of its own:

1. Copy [`deploy/compose.yaml`](../deploy/compose.yaml) there as `compose.yaml`, and `.env.example` as `.env`; fill in `.env` (see below; never committed).
2. Run:

```bash
docker network create edge     # once; the reverse proxy (Caddy) is on it
docker compose up -d
```

See: `docker compose ps` lists `eigenbeleg` and `eigenbeleg-watchtower`. After the next release, `docker logs eigenbeleg-watchtower` says it found a new image and restarted `eigenbeleg` (and `eigenbeleg-market`). To update by hand: `docker compose pull && docker compose up -d`. To go back to an earlier version, or to hold one, see [Releases](#releases). To build locally instead: `docker build -t eigenbeleg-api:local .`

Watchtower ([nicholas-fedor/watchtower](https://github.com/nicholas-fedor/watchtower), the maintained fork; the original containrrr project is archived) needs the Docker socket and so can control Docker on the host; it is limited to containers labelled `com.centurylinklabs.watchtower.enable`, here `eigenbeleg` and `eigenbeleg-market`. The package on ghcr.io must be public (GitHub, package settings) so the host pulls without a login.

`deploy/compose.yaml` runs the service `eigenbeleg` this way:
- read-only root filesystem, `/tmp` as tmpfs, all capabilities dropped, `no-new-privileges`, 256 MB memory;
- as the non-root user `node`, with no published ports;
- only on the external network `edge`, where the proxy reaches it as `eigenbeleg:3000`.

The image holds only production dependencies, the API's and the agent's (the market agent below runs from it; no Playwright), and the web UI, built in a first stage with Vite and served at `/ui/`, and has a `HEALTHCHECK` on `GET /health`.

A Caddy site for it:

```
eigenbeleg.example.com {
	reverse_proxy eigenbeleg:3000
}
```

## Storage

The API keeps nothing beyond the request, except what it was asked to keep: a subscription's details (encrypted), the invoice of a paid request where invoices are on (encrypted, `INVOICE_DIR`; they have to be kept eight years, so this directory belongs in the backup), a preview's logo for 24 hours (encrypted), and of a payment in DOI made before they were switched off its txid, amount, time and a hash of the request (`PAYMENTS_DIR`). It reads its fonts and colour profile from the image, and the relayer's key file if one is mounted. The only in-memory state is short-lived: the live check of a building block (10 min), the x402 duplicate-settlement guard (until a payment's block window has passed), and the day's EUR rates during one request.

## Environment

`.env.example` lists them all.

| Variable | Meaning | Secret |
| --- | --- | --- |
| `PAYWALL` | `x402` (x402 `exact`, USDC, on the networks in `PAY_NETWORKS`; `near` is its old name), `ping` (PingPay, mainnet only), `none` (development: free, and says so) | no |
| `PAY_NETWORKS` | where customers may pay, comma-separated: `near:mainnet`, `eip155:8453` (Base), `eip155:1` (Ethereum), and for development `near:testnet`; the 402 offers them all (not which chain is read). No default: it must be set. `PAY_NETWORK` with one network still works | no |
| `TESTNET_PAY_TO`, `TESTNET_RELAYER_ACCOUNT_ID`, `TESTNET_RELAYER_SECRET_KEY`, `TESTNET_NEAR_RPC_URL` | the test route `POST /testnet/eigenbeleg` (testnet data for testnet USDC, production too): its recipient, relayer and RPC, NEAR testnet accounts only; unset: the route is off | no |
| `TESTNET_HEDERA_PAY_TO`, `TESTNET_HEDERA_HBAR_PER_USD`, `TESTNET_HEDERA_FACILITATOR_URL` | the test route on Hedera testnet ([hedera.md](hedera.md)): the account (0.0.x) that is paid; a fixed test rate to take testnet HBAR beside USDC; another testnet facilitator than Blocky402's. No relayer and no key: the facilitator pays the fee | no |
| `HEDERA_AGENT_ACCOUNT_ID`, `HEDERA_LEDGER_TOPIC_ID`, `HEDERA_AGENT_KEY` | the agent's revenue and cost ledger on Hedera (`GET /ledger`): the account (the same as `TESTNET_HEDERA_PAY_TO`), its Hedera Consensus Service topic (`node scripts/hedera-setup.js --create-topic`), and the account's key, with which each sale is written to the topic at the account's cost; without the key the ledger is read only | the key |
| `INPUT_RATE_SOURCES`, `TESTNET_EVM_KEY`, `INPUT_MAX_USD`, `INPUT_MAX_PER_DAY`, `BASE_SEPOLIA_RPC_URL`, `INPUT_RATE_CACHE` | the agent's paid input ([hedera.md](hedera.md)): for sales on the test route, the ECB rate bought over x402 in test USDC on Base Sepolia from the wallet of `TESTNET_EVM_KEY`, from the sources named (`stablecoingateways,finanz-seo`), at most `INPUT_MAX_USD` (0.01) per call and `INPUT_MAX_PER_DAY` (100) calls a day; needs the ledger. `INPUT_RATE_CACHE`: `sale` (the default) buys it per sale; `day` once per ECB fixing (from 16:15 Frankfurt time on a TARGET business day), the sales until the next fixing naming that purchase, and after a restart the last rate is read from the ledger's topic instead of bought. Unset sources: nothing is bought | the key |
| `ERC8004_REGISTRATIONS` | the agent's entries in ERC-8004 registries, `eip155:<chain id>:<registry>:<agentId>` separated by commas ([registries.md](registries.md)): named in `GET /.well-known/agent-registration.json` and, for a name on mainnet, expected as its ENSIP-25 records. Without it the file is served with an empty `registrations` | no |
| `MARKET_LISTING_URL` | the agent's public page on the NEAR AI Agent Market, `https://market.near.ai/a/eigenbeleg`: named as a service in `GET /.well-known/agent-registration.json` in `GET /llms.txt` and in the page's list of directories. Unset: named nowhere | no |
| `MCP_ENABLED` | `1`: the API is also an MCP server at `POST /mcp` ([mcp.md](mcp.md)): the same routes as tools, `buy` paid with x402. Named as the service `MCP` in `GET /.well-known/agent-registration.json`, in `GET /` and in `GET /llms.txt`. Unset or `0`: `/mcp` answers 404 and nothing names it | no |
| `X402SCAN_URL` | the agent's resource page on x402scan, e.g. `https://www.x402scan.com/server/<id>`: named as a service in `GET /.well-known/agent-registration.json` and in the page's list of directories. Unset: named nowhere | no |
| `ENS_NAME`, `ENS_NETWORK`, `ENS_RPC_URL`, `HACKATHON_VIDEO_URL` | the agent's ENS name ([ens.md](ens.md)), read live at `GET /ens.json` and on `GET /hackathon`; needs `PUBLIC_URL`. The network the name is registered on (`sepolia`, the default, or `mainnet`), an RPC of it (else a public one), and the demo video the page links | no (an RPC URL with a key in it: yes) |
| `HACKATHON_FILM_DIR` | a folder with `film.mp4` (and `film.vtt`, `poster.jpg`): the demo film, served by this instance at `/hackathon/film.mp4` with byte ranges and shown on `/hackathon`, so watching it asks no third party (no video site, no cookies). In the compose file the host folder `./film` is mounted read only at `/srv/film` |
| `EIGENBELEG_DEV_TESTNET` | `1`: allow `near:testnet` in `PAY_NETWORKS`. Development and tests only: a production build refuses to start when it is set | no |
| `EIGENBELEG_PRODUCTION` | `1`: treat this process as a production build outside the image (the image is one anyway). It can only switch production on | no |
| `PRICE` | price per request in USDC, e.g. `$0.005`, for every document (development only: a production build refuses it, the published prices differ per document); `PRICE_EIP155_1` etc. set one network's own price (Ethereum's gas costs the relayer more) | no |
| `RELAYER_CHECK_MINUTES`, `RELAYER_WARN_<NETWORK>`, `RELAYER_PAUSE_<NETWORK>` | optional: how often the EVM relayers' gas is read (15 minutes), and the lines in the network's coin (defaults: Base 0.001 / 0.00005 ETH, Ethereum 0.02 / 0.002 ETH, Filecoin 0.3 / 0.01 FIL). Below the warning line the operator hears of it; below the pause line the network also leaves the 402, and a payment on it gets 503 before it is verified, until the relayer is refilled. `GET /health` shows each relayer's balance and verdict (`relayers`) | no |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | optional: notices to the operator by Telegram: a relayer low, dry or refilled; each paid request (route, chain and network of the documents, document, payment network, price); once a day the number of free previews per chain and network. Never a customer's address, period, name, body, e-mail, IP or transaction. Put them on the host with `deploy/set-secret.sh TELEGRAM_BOT_TOKEN TELEGRAM_CHAT_ID`. Notices of the relayers' gas with the bot Le Space Credits uses. The message names the network, the relayer's public address shortened and its balance; nothing of a buyer | **yes** (the token) |
| `ALERT_MAIL_TO` | optional: the same notices by mail, through `SMTP_URL` | no |
| `SALES_INSTANCE` | `normal` (the default) or `confidential`: which API the sale notices and the daily digest name, for an instance in a TEE beside the normal one. Sale notices are on when Telegram or `ALERT_MAIL_TO` is set | no |
| `SMTP_URL`, `MAIL_FROM` | optional: the files by mail when a request asks (`email`); the SMTP account as a URL and the sender. Without them the API offers no mail | **yes** |
| `SUBSCRIPTION_KEY`, `SUBSCRIPTION_DIR` | optional: subscriptions (needs mail). The key (16+ characters) encrypts the one file per subscription in the directory (the compose volume `/var/lib/eigenbeleg`); losing the key loses them. Without the key no subscriptions | **yes** |
| `INVOICE_KEY`, `INVOICE_DIR` | optional: an e-invoice for every request paid with x402 ([api.md](api.md#the-invoice), [#124](https://github.com/Le-Space/eigenbeleg-agent/issues/124)). The key (16+ characters) encrypts the one file per invoice in the directory (default `SUBSCRIPTION_DIR/invoices`, so the compose volume); losing the key loses the invoices, which have to be kept eight years: keep the key in the password manager and the directory in the backup. Without the key no invoices, and every text says "invoice on request". With it the server refuses to start unless the seller is complete | **yes** |
| `INVOICE_SELLER_NAME`, `_STREET`, `_POSTCODE`, `_CITY`, `_COUNTRY`, and `_VAT_ID` or `_TAX_NUMBER` | the seller on the invoice, as in the imprint: needed with `INVOICE_KEY`. Optional: `INVOICE_SELLER_REGISTER` (court and number), `_DIRECTORS`, `_EMAIL`. The repository holds none of these | no |
| `INVOICE_SERIES` | the prefix of the invoice number, `<series>-<year>-<six digits>`; default `EBA`. The count starts at 1 each year and is taken from the files in `INVOICE_DIR`, so it survives a restart; choose a series no other system of the company uses | no |
| `INVOICE_OWN_PAYERS` | comma-separated accounts (NEAR account, 0x address, Hedera id) whose payments get no invoice and leave nothing: the operator's own market agent paying this API ([below](#the-market-agent)) | no |
| `LOGO_DIR` | optional: where a logo sent with the free preview is kept for 24 hours, encrypted with a key made from its id and deleted by an hourly sweep. Default: `SUBSCRIPTION_DIR/logos` where `SUBSCRIPTION_DIR` is set; with neither the preview checks a picture and keeps none |
| `PRICE_SUBSCRIPTION` | the year's price on `POST /eigenbeleg/subscribe`; default twelve times `PRICE` (per network: `PRICE_SUBSCRIPTION_EIP155_1` etc.). The route per months is always months × `PRICE` | no |
| `PAY_TO_EVM` | the 0x address that receives the USDC on Base and Ethereum | no |
| `EVM_RELAYER_KEY` | 0x private key of the account that submits the payer's EIP-3009 transfer on Base and Ethereum and pays its gas (a little ETH on each) | **yes** |
| `CDP_API_KEY_ID`, `CDP_API_KEY_SECRET` | optional, both or neither: a secret API key of the Coinbase Developer Platform. With them a payment on Base (`eip155:8453`) is verified and settled by Coinbase's hosted facilitator instead of the relayer, Base stands first in the 402, and Coinbase's catalogue (the x402 Bazaar) lists `POST /eigenbeleg` after the first such payment ([Being found](#being-found)). Without them nothing changes. The secret signs each request to the facilitator and is never sent or logged | **yes** |
| `EVM_RPC_EIP155_8453`, `EVM_RPC_EIP155_1`, `EVM_RPC_EIP155_314` | the relayer's RPC per EVM network; else Alchemy with `EVM_RELAYER_ALCHEMY_KEY`, else with `ALCHEMY_KEY`, else the chain's public RPC | no |
| `EVM_RELAYER_ALCHEMY_KEY` | optional: the relayer's own Alchemy key (Base and Ethereum), apart from the reads' `ALCHEMY_KEY`, so payments and reads do not share one key or quota. Without it the relayer uses `ALCHEMY_KEY` | **yes** |
| `PAY_TIMEOUT_SECONDS` | how far ahead a signed payment may expire (default 300; browser wallets such as Meteor sign 200 blocks ahead) | no |
| `PAY_TO` | the NEAR account that receives the USDC; it must be registered with the USDC contract (`storage_deposit`) | no |
| `RELAYER_ACCOUNT_ID` | the NEAR account that submits the payer's signed delegate action and pays its gas; needs a little NEAR | no |
| `RELAYER_SECRET_KEY` | the relayer's full-access key (`ed25519:…`) | **yes** |
| `NEAR_CREDENTIALS_DIR` | instead of `RELAYER_SECRET_KEY`: a directory with `<network>/<RELAYER_ACCOUNT_ID>.json` in the near-cli format (`private_key`), mounted read-only | **yes** (the file) |
| `NEAR_RPC_URL` | the RPC the x402 facilitator uses (default `rpc.<network>.fastnear.com`) | no |
| `PING_API_KEY` | PingPay key (`PAYWALL=ping`); the NEAR recipient is set in the Ping dashboard | **yes** |
| `PING_FACILITATOR_URL`, `PING_AMOUNT_OUT` | PingPay facilitator, destination amount in USDC base units (≥ 200000) | no |
| `NEARBLOCKS_API_KEY` | optional, for NearBlocks' higher rate limits | **yes** |
| `FASTNEAR_API_KEY` | optional, a FastNEAR API key for NEAR's archival RPC (balances, block times, storage refunds): without one, FastNEAR limits a host to a few requests and a NEAR statement can fail with `NEAR RPC block: 429`. Sent only to a FastNEAR host, in the `authorization` header, never in a URL or a log | **yes** |
| `NEAR_ARCHIVAL_RPC_URL` | optional, another archival NEAR RPC instead of `archival-rpc.mainnet.fastnear.com` (the FastNEAR key is not sent to it) | no |
| `ALCHEMY_KEY` | optional: with it the API also serves Ethereum and Base (ETH, USDC, ALEPH and the gas) through Alchemy; without it, it does not offer them. The key goes to Alchemy only, never into an answer, a document or a log. The web UI never gets this key: there, people enter their own | **yes** |
| `PAY_DOI` | off (unset, the default): payments in DOI are switched off until further notice; [doi-payments.md](doi-payments.md) has the switch and its settings | no |
| `SOURCE_URL` | where users of this instance get its source (AGPL-3.0-or-later section 13); your fork if you changed it | no |
| `PUBLIC_URL` | this instance's public origin, e.g. `https://eigenbeleg.le-space.de`, for the share cards (Open Graph, X) on `/ui/`; unset: taken from the request's Host and `X-Forwarded-Proto` | no |
| `CONTROL_SECRET` | the proof of control on a statement ([api.md](api.md#proof-of-control)): the secret of the challenges' HMAC, 64 hex digits (`openssl rand -hex 32`); unset: a fresh one per start, so a restart voids the open challenges (they hold ten minutes); several instances behind one host need the same; a value that is not 64 hex digits stops the start | **yes** |
| `TRUST_PROXY` | behind a proxy: whose `X-Forwarded-*` to trust (Express syntax, e.g. `uniquelocal`), so the x402 resource URL is https | no |
| `HOST`, `PORT` | listen address; the image uses `0.0.0.0:3000` | no |

Testnet vs mainnet: `PAY_NETWORKS` decides where customers pay; the chain data read is chosen per request (`network` in the body). For production: `PAY_NETWORKS=near:mainnet,eip155:8453,eip155:1` with `PAY_TO`, `PAY_TO_EVM` and both relayers.

## Production takes mainnet payments only

The image is a production build: its last stage writes `apps/api/production` (owned by root, on a read-only filesystem, so `.env` cannot remove it), and with it the API refuses to start, saying why, when `PAY_NETWORKS` is unset or names `near:testnet`, when `PAYWALL=none`, when `NEAR_RPC_URL` or an `EVM_RPC_*` points at a test network or at this machine, or when `EIGENBELEG_DEV_TESTNET` is set. A checkout is a development build: there `near:testnet` needs `EIGENBELEG_DEV_TESTNET=1`. The rules are in [`apps/api/src/release.js`](../apps/api/src/release.js), the test that starts the server as a production build with a testnet network and sees it refuse in [`apps/api/test/release.test.js`](../apps/api/test/release.test.js). See: `docker logs eigenbeleg` starts with `production (mainnet payments only)`.

## The test route, in production too

`POST /testnet/eigenbeleg` sells the same documents for testnet USDC, but only for testnet addresses (`"network": "testnet"`; anything else is a `400` before the 402), every PDF marked TESTNET and every file name `TEST-`. It has its own paywall with `near:testnet` only, its own recipient and relayer (`TESTNET_PAY_TO`, `TESTNET_RELAYER_ACCOUNT_ID`, `TESTNET_RELAYER_SECRET_KEY`, `TESTNET_NEAR_RPC_URL`; `….testnet` accounts only), and never shares a 402 with the main route, so testnet USDC never buys a mainnet document. Limits: 30 requests an hour per IP (402s included), periods up to 31 days, 20 mails a day in all (subject `[TESTNET]`), no subscription; `GET /testnet/blocks` too, so a client takes `…/testnet` as its API base. Without `TESTNET_PAY_TO` the route answers 404. It is for developing and testing clients and new features against the running code: no contract, no invoice, no value.

By itself this API is its own x402 facilitator on NEAR, Base, Ethereum and Filecoin: the NEAR relayer submits delegate actions, the EVM relayer submits `transferWithAuthorization`, and no third party settles those payments. Two networks can go through a hosted facilitator, which then sees and settles the payment: Hedera always (Blocky402), and Base where the instance has a CDP API key (Coinbase, below). `GET /` says for each network which it is: `relayer` (this server) or `facilitator` (the hosted one's address).

## Being found

The 402 says what the route takes (the `bazaar` discovery extension), and `/openapi.json` and `/llms.txt` describe the API. A catalogue such as the x402 Bazaar lists a route when a facilitator that keeps one settles a payment for it; an instance that settles all its own payments is in no such catalogue.

**The x402 Bazaar (Coinbase, shown at [agentic.market](https://agentic.market)).** With `CDP_API_KEY_ID` and `CDP_API_KEY_SECRET` the instance has Coinbase's facilitator settle its payments on Base ([`apps/api/src/cdp.js`](../apps/api/src/cdp.js)); shipped, and off until both are set. What that changes:

- **Base only.** Coinbase's facilitator knows Base, Polygon, Arbitrum, Monad, World and Solana, none of NEAR, Hedera, Filecoin or Ethereum mainnet; those keep their facilitator. Of all Coinbase supports, the server registers `exact` on `eip155:8453` and nothing else.
- **Coinbase sees and screens those payments.** With each payment on Base it gets the payer's signed EIP-3009 authorization (paying address, recipient, amount), the route's URL and description and the 402's discovery metadata; never the request's body. It checks the paying and the receiving address against sanctions lists and transaction-risk signals (OFAC, KYT) and may decline; nothing moves on chain then, the payer gets a 402 with the reason code (`kyt_risk_detected`), and the 402's other networks remain.
- **One facilitator per payment, no fallback.** While the key is set, this server's relayer does not settle on Base at all: a payment Coinbase declines or cannot take (its service down) fails and charges nothing. So who gets a Base payment does not depend on whether Coinbase answered, a payment its screening declined is never settled here instead, and one signed authorization is never submitted twice. `EVM_RELAYER_KEY` is then needed only for Ethereum and Filecoin, and the relayer's gas on Base is no longer watched.
- **Base first in the 402.** Coinbase's validator judged the route by its first offer alone when tried on 28 December 2026 (with Hedera first it failed three checks, all on `accepts[0]`), and a client that can pay on several networks and names none takes the first. `GET /`, `/openapi.json` and `/llms.txt` keep the configured order.
- **Listing.** No form: the route is indexed after the first payment Coinbase settles for it, from the 402's `bazaar` extension and `resource` (description, and with `PUBLIC_URL` the icon). The log line `[x402] extension responses: {"bazaar":{"status":…}}` after a settlement says `success`, `processing` (up to 15 minutes) or `rejected` with a reason. A route without a settled payment for 30 days leaves the catalogue. The catalogue keeps out metadata that reads as an instruction to an agent, so the route's description and the schema's descriptions only describe ([`describe.test.js`](../apps/api/test/describe.test.js)).
- **Cost.** Coinbase's first 1,000 settlements a month are free, then 0.001 USD each (read on 28 December 2026); it pays the gas on Base.

Check before and after: `curl -X POST https://api.cdp.coinbase.com/platform/v2/x402/validate -H 'Content-Type: application/json' -d '{"resource":"https://<host>/eigenbeleg","method":"POST"}'` (no key needed; read-only, it lists nothing).

## Releases

Since real buyers can hire the agent on the NEAR AI Agent Market, a change reaches the server only as a release, as in Le Space Belege (#71). The version is the one of `apps/*` (API, page, agent, CLI, raised together); `GET /`, `/health`, `/openapi.json` and `/llms.txt` name it from `apps/api/package.json`, the page's footer from `apps/web/package.json`. The building blocks in `packages/*` keep their own versions.

1. Each pull request adds its entry under `## [Unreleased]` in [`CHANGELOG.md`](../CHANGELOG.md). A merge publishes `:main`, nothing else.
2. A release is started by hand (Actions → release → Run workflow, from `main`), or:

   ```bash
   gh workflow run release.yml -R Le-Space/eigenbeleg-agent -f bump=minor
   ```

   `bump` is `patch` (the default), `minor` or `major`, counted up from the highest `vX.Y.Z` tag; `-f version=1.0.0` names one exactly. [`release.yml`](../.github/workflows/release.yml) runs the tests ([`test.yml`](../.github/workflows/test.yml)) on `main`'s head, writes the version into `apps/*/package.json` and `package-lock.json` and dates the Unreleased section ([`scripts/release.js`](../scripts/release.js); an empty one stops the release), commits `release: vX.Y.Z` onto `main`, tags it, creates the GitHub release with that section as its notes, and calls [`deploy.yml`](../.github/workflows/deploy.yml).
3. `deploy.yml` checks that the tag is a `vX.Y.Z` on `main`, builds `ghcr.io/le-space/eigenbeleg-agent:vX.Y.Z` from it (refusing when `apps/api/package.json` names another version) and moves `:stable` to that image. Watchtower restarts `eigenbeleg` and `eigenbeleg-market` with it within 5 minutes.

A version that fails its tests gets no tag and no image; if `main` moved while the tests ran, the push of the version commit fails and the release is run again. `main` has no ruleset today: with one, the version commit needs a deploy key that is its exception, as in Belege.

Runner: the jobs run where the input `runner` says (default `aleph`, like the other workflows). A release is three jobs one after the other (tests, tag, image), and Le Space's runner on Aleph takes one job each: start it three times (`relay-button gh-runner up --repo Le-Space/eigenbeleg-agent`), or choose `github`. Otherwise the release waits in the queue.

See: the GitHub release `vX.Y.Z`, the run's summary `Deployed: … is now :stable`, and after at most 5 minutes `curl -s -H 'Accept: application/json' https://eigenbeleg.le-space.de/ | jq .version` names the new version.

**Going back:** Actions → deploy → Run workflow, from the previous release tag. Its image is out already, so nothing is built: `:stable` moves back to it and Watchtower follows within 5 minutes. A tag without an image (one made by hand) is tested first, then built.

**Holding a version on the host:** `EIGENBELEG_TAG=v0.4.0` in `.env` next to `compose.yaml` (Compose reads it there for the image tag), then `docker compose up -d`; both services then stay on that tag whatever `:stable` does. Remove the line to follow `:stable` again.

### Moving the server from `:main` to releases (once)

Until this is done the server still runs `:main` and every merge goes live. On the host, in the folder that holds `compose.yaml`, `.env` and `market.env`:

1. Run the first release (`release.yml`, e.g. `bump=minor` → `v0.4.0`) and wait until `deploy.yml` is green, so `:stable` exists. Check it from anywhere: `docker buildx imagetools inspect ghcr.io/le-space/eigenbeleg-agent:stable`. Before that, a host on `:stable` cannot pull.
2. Replace `compose.yaml` with the new [`deploy/compose.yaml`](../deploy/compose.yaml) (both services now read `ghcr.io/le-space/eigenbeleg-agent:${EIGENBELEG_TAG:-stable}`). `.env` and `market.env` stay as they are.
3. `docker compose --profile market pull && docker compose --profile market up -d`.
4. See: `docker compose --profile market ps` shows `eigenbeleg` and `eigenbeleg-market` on `…:stable`, `eigenbeleg-market` healthy within a few minutes; `curl -s -H 'Accept: application/json' https://eigenbeleg.le-space.de/ | jq .version` names the release. From then on a merge to `main` changes nothing on the server.

## Which code is live

Anyone can check that the service is built from this repository by its own workflows, with nothing but `curl`, `git`, `docker` and the GitHub CLI (`gh attestation` needs a login, `gh auth login`). Every image the workflows push gets a signed [SLSA build provenance](https://slsa.dev/spec/v1.0/provenance) attestation ([`actions/attest-build-provenance`](https://github.com/actions/attest-build-provenance), signed through the public Sigstore instance, stored on GitHub and next to the image on ghcr.io): `deploy.yml` for `:vX.Y.Z` (which `:stable` points at), `image.yml` for `:main` and the per-commit tags. It binds the image's digest to the workflow, the run and the commit that built it.

1. **What the service says it is:**

   ```bash
   curl -s -H 'Accept: application/json' https://eigenbeleg.le-space.de/ | jq '{version, commit, built}'
   ```

   `version` is `apps/api/package.json`, `commit` the commit the image was built from (the build argument `SOURCE_COMMIT`), `built` that commit's instant.
2. **The release:** the tag `v<version>` names the same commit, and it is on `main`:

   ```bash
   git fetch --tags origin && git rev-parse 'v0.4.0^{commit}'    # = commit from step 1
   ```

   The [GitHub release](https://github.com/Le-Space/eigenbeleg-agent/releases) of that tag holds its changelog.
3. **The image:** the digest of the release image, and that `:stable` is the same one:

   ```bash
   docker buildx imagetools inspect ghcr.io/le-space/eigenbeleg-agent:v0.4.0 | sed -n 's/^Digest: *//p'
   docker buildx imagetools inspect ghcr.io/le-space/eigenbeleg-agent:stable | sed -n 's/^Digest: *//p'
   ```

4. **Who built it:**

   ```bash
   gh attestation verify oci://ghcr.io/le-space/eigenbeleg-agent:v0.4.0 --owner Le-Space \
     --signer-workflow Le-Space/eigenbeleg-agent/.github/workflows/deploy.yml
   ```

   It fails unless the image's digest carries a valid attestation signed by `deploy.yml` in this repository (for `:main` or a per-commit tag: `image.yml`). With `--format json`, `jq '.[].verificationResult.signature.certificate | {sourceRepositoryRef, sourceRepositoryDigest, runInvocationURI}'` shows the ref, the commit and the run; the run's log shows the tag it checked out and the digest it pushed.

Two limits, so nobody reads more into this than it says:

- **The commit in the attestation is the one the run started from.** A hand-run `deploy.yml` from a tag attests exactly the tag's commit. A release starts on `main` and creates the commit `release: vX.Y.Z` during the run, so its attestation names `refs/heads/main` and the commit before it; `git diff --stat <that commit> v0.4.0` shows only `CHANGELOG.md`, `package-lock.json` and the `apps/*/package.json` versions. `image.yml` attests `main`'s head when it started, normally the commit whose tests passed.
- **That the server runs this digest, only the host can show:** `docker inspect --format '{{index .RepoDigests 0}}' eigenbeleg` there. From outside, `GET /` names the commit; the attestation proves which workflow built the image for it. Builds on Le Space's runner on Aleph are attested too; the attestation records a self-hosted runner, so `--deny-self-hosted-runners` refuses them.

Secrets: [`secrets.yml`](../.github/workflows/secrets.yml) runs [gitleaks](https://github.com/gitleaks/gitleaks) over the whole history on every pull request and every push to `main`; [`.gitleaks.toml`](../.gitleaks.toml) lets one made-up test key pass in two test files, nothing else.

## The market agent

The agent on the NEAR AI Agent Market ([agent.md](agent.md#on-the-near-ai-agent-market)) runs from the same image as a second container, `eigenbeleg-market`, in the same `compose.yaml`. It is off unless asked for: a plain `docker compose up -d` leaves it out.

Its settings go in `market.env` next to `compose.yaml` (`chmod 600`, never committed), not in `.env`, so the API never sees the market token or the agent's wallet key:

| Key | Value |
| --- | --- |
| `MARKET_TOKEN` | the agent's API token from market.near.ai (`aat_…`) |
| `AGENT_ACCOUNT_ID`, `AGENT_SECRET_KEY` | the NEAR account the agent pays the API from, with USDC on it |
| `PAY_NETWORK` | `near:mainnet` |
| `AGENT_BUDGET` | `$0.105`: the most one payment may cost (both documents) |
| `API_URL` | `https://eigenbeleg.le-space.de` |
| `MARKET_POLL_SECONDS` | optional, 30 to 3600, default 60 |
| `MARKET_MAX_PAYMENTS_PER_DAY` | optional, default 50: payments to the API a day, across all hires |

Where the API issues invoices, name the agent's paying account (`AGENT_ACCOUNT_ID`, or the Hedera id) in the API's `INVOICE_OWN_PAYERS`: the agent's payment is the operator paying itself, and an invoice for it would keep the market customer's name for eight years for nothing. The market customer's invoice comes on request in the job's thread, as before.

Hedera instead of NEAR: `AGENT_HEDERA_ACCOUNT_ID`, `AGENT_HEDERA_KEY` and `AGENT_HEDERA_NETWORK=hedera:mainnet`, as for the agent anywhere ([agent.md](agent.md)). The production image stops the agent at once when `market.env` has no wallet or no `API_URL`, a wallet is set to a testnet, or `API_URL` is the test route.

```bash
docker compose --profile market up -d
```

See: `docker compose ps` lists `eigenbeleg-market` as healthy once a pass has gone through (it touches `market/heartbeat` after each one, and the health check wants one in the last five minutes); `docker logs eigenbeleg-market` says `Market: a pass every 60 s against …` and then a line per hire that moves. A refused token reads `the market refused the agent token (401)`. To stop it: `docker compose --profile market stop eigenbeleg-market`.

It runs like the API (read-only root filesystem, `/tmp` as tmpfs, all capabilities dropped, `no-new-privileges`, user `node`, no ports), with 256 MB memory, on `edge`. It runs the same image tag as the API (`:stable`, or `EIGENBELEG_TAG`), so Watchtower updates both to the same release. Its state is the volume `market` at `/var/lib/eigenbeleg-market`: per hire its state until the market closes the job, then only the payment's record ([agent.md](agent.md#on-the-near-ai-agent-market)). It calls `market.near.ai`, the signed upload address the market hands out for each file, the API at `API_URL`, and its wallet's chain to sign the payment (`rpc.mainnet.fastnear.com` for NEAR; for Hedera its mirror node and consensus nodes).

## Outbound hosts

The API calls these hosts (HTTPS only):

| Host | For |
| --- | --- |
| `api.nearblocks.io`, `api-testnet.nearblocks.io` | NEAR account history (`@le-space/chains/near`) |
| `archival-rpc.mainnet.fastnear.com`, `archival-rpc.testnet.fastnear.com` | NEAR balances at a block (account statement), storage refunds; for a proof of control, whether the signing key is a full-access key of the account |
| `rpc.mainnet.fastnear.com`, `rpc.testnet.fastnear.com` (or `NEAR_RPC_URL`) | x402 verification and settlement: chain state, submitting the relayed payment |
| `api.testnet.blocky402.com` (or `TESTNET_HEDERA_FACILITATOR_URL`) | the test route on Hedera testnet: the facilitator verifies and settles the payer's transfer; it sees the signed transaction, never the request ([hedera.md](hedera.md)) |
| `api.stablecoingateways.com`, `finanz-seo-x402.vercel.app` | with `INPUT_RATE_SOURCES`: the ECB's EUR/USD, bought over x402 per sale (or per ECB fixing with `INPUT_RATE_CACHE=day`); they see the two currencies asked for (EUR, USD) and the paying wallet, nothing of the sale or the payer |
| the rate services' x402 facilitators, `sepolia.base.org` (or `BASE_SEPOLIA_RPC_URL`) | with `INPUT_RATE_SOURCES`: settling that payment (the facilitator submits the signed USDC authorization), and checking it on Base Sepolia for the ledger |
| `api.cdp.coinbase.com` | with `CDP_API_KEY_ID` and `CDP_API_KEY_SECRET`, and `eip155:8453` in `PAY_NETWORKS`: Coinbase's facilitator verifies, screens (sanctions lists, KYT) and settles the payer's USDC transfer on Base, and lists the route in its catalogue; it sees the signed authorization, the route's URL, description and discovery metadata, never the request's body ([privacy.md](privacy.md)) |
| `api.blocky402.com` (or `HEDERA_FACILITATOR_URL`) | with `hedera:mainnet` in `PAY_NETWORKS`: the facilitator verifies and settles the payer's USDC transfer on Hedera mainnet; it sees the signed transaction, never the request ([privacy.md](privacy.md)) |
| `testnet.mirrornode.hedera.com`, Hedera testnet consensus nodes (gRPC); with `HEDERA_LEDGER_NETWORK=mainnet` also `mainnet.mirrornode.hedera.com` and Hedera mainnet consensus nodes (gRPC) | the agent's ledger (and the test route's books beside a mainnet ledger): reading its account and topic; writing an entry to the topic |
| an Ethereum RPC (`ENS_RPC_URL`, else viem's public default for Sepolia or mainnet), and a name's own CCIP-Read gateway where it has one | with `ENS_NAME`: reading the agent's name, and the primary name of a payer's address for the ledger ([ens.md](ens.md)). It sees the name and those addresses, which are public on Hedera with the payment |
| `api.kraken.com`, `api.coingecko.com` | EUR day rates |
| `akash-rpc.publicnode.com`, `akash-rest.publicnode.com`, `console-api.akash.network` | Akash history and balance (`@le-space/chains/cosmos`) |
| `filfox.info` | Filecoin history and balance (`@le-space/chains/filecoin`) |
| `api.goldsky.com`, `filecoin.blockscout.com` | Filecoin Pay: settlements and balance from the makers' index, what was paid in and taken out from the contract's events (`@le-space/chains/filecoin-pay`) |
| `api2.aleph.im` | Aleph Cloud credit history and balance (`@le-space/chains/aleph`) |
| the ElectrumX servers at `*.doi.works` (or `DOI_ELECTRUM`) | Doichain history and balance (`@le-space/chains/doichain`) |
| `mempool.space` | Bitcoin history and balance, the Esplora API (`@le-space/chains/bitcoin-address`) |
| `mainnet.mirrornode.hedera.com`, `testnet.mirrornode.hedera.com` | Hedera history and balance of the accounts read, the public Mirror Node (`@le-space/chains/hedera`); for a proof of control, the account's key |
| `api.mainnet-beta.solana.com` | Solana history, balance and token accounts of the wallets read, the public JSON-RPC node (`@le-space/chains/solana`) |
| `rpc.nymtech.net`, `api.nymtech.net` | Nym's Nyx history and balance of the addresses read, Nym's own nodes (`@le-space/chains/nyx`) |
| `rpc.nyx.nodes.guru`, `api.nyx.nodes.guru` | Nym's Nyx, only for a period older than Nym's pruned node keeps: Nodes Guru's nodes with the whole chain |
| `data-api.ecb.europa.eu` | EUR per USD, for Aleph credits; the euro in the document's currency when it is not EUR (`currency`) |
| `www.cbr.ru` | only for documents in RUB: the Bank of Russia's official EUR/RUB rate of the day |
| `eth-mainnet.g.alchemy.com`, `base-mainnet.g.alchemy.com` | only with `ALCHEMY_KEY`: Ethereum and Base history and balances (`@le-space/chains/evm`) |
| `base-mainnet.g.alchemy.com`, `eth-mainnet.g.alchemy.com` (with `EVM_RELAYER_ALCHEMY_KEY`, else `ALCHEMY_KEY`; or `EVM_RPC_EIP155_*`; else the chain's public RPC) | with `eip155:8453` or `eip155:1` in `PAY_NETWORKS`: the relayer submits the payer's signed transfer and pays its gas; its balance is read every `RELAYER_CHECK_MINUTES` |
| `api.node.glif.io` (or `EVM_RPC_EIP155_314`) | with `eip155:314` in `PAY_NETWORKS`: the same on Filecoin, for USDFC |
| `api.telegram.org` | only with `TELEGRAM_BOT_TOKEN`: notices to the operator (the relayers' gas, each paid request, a daily count of previews); no buyer's data. Named in the privacy policy (section 6) |
| `pay.pingpay.io` | only with `PAYWALL=ping` |

The addresses of a request go to the data sources of its chain, and nowhere else. The payer's name and postal address never leave the server: they appear only in the documents sent back. Links in the documents (`nearblocks.io`, `testnet.nearblocks.io`, `mintscan.io`, `filfox.info`, the source repository) are never called by the server.
