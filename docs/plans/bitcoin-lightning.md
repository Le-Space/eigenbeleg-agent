# Plan: paying the API with Bitcoin (Lightning first, on chain as an option)

Status: **draft plan, nothing built.** Written 2026-12-22. No keys, wallets or accounts were made for it, and nothing was signed or sent. Sources were read, not contacted.

Scope: `POST /eigenbeleg` and the subscription routes behind the x402 paywall (`apps/api/src/paywall.js`). Today they take USDC on NEAR and Hedera mainnet; Base and Filecoin (USDFC) are prepared and off.

Since then `packages/onchain-pay` and `packages/ln-pay`, which this plan names, have moved to `@le-space/pay` (npm, from Le-Space/belege).

Labels used below: **REAL** means shipped, merged into a spec, or in use. **PROPOSAL** means an open PR, a draft, or a roadmap. **UNVERIFIED** means a claim we read but could not confirm.

---

## 1. Summary

1. **x402 has a Lightning scheme (REAL).** `exact` on network `lnbtc:000000000019d6689c085ae165831e93` was merged into the x402 spec in September 2026, after Block joined the x402 Foundation and contributed Lightning. How it works:
   - The 402 carries a fresh BOLT11 invoice whose description hash commits to the exact HTTP request.
   - The client pays it and sends back the preimage.
   - The server checks `sha256(preimage) == payment_hash` itself. It needs no facilitator and no access to the node for that check.
   - This fits our paywall as one more entry in `accepts`, with this server as its own facilitator, as it already is for NEAR and EVM.
2. **Recommended receiver:** a Lightning node on a separate machine, never on the public API host. The API holds only a credential that can **create invoices and nothing else**. The first choice is **phoenixd** with its `limited-access` password, which cannot reach any spending endpoint. LND with `invoice.macaroon` (alone or inside a revived BTCPay Server) is the second.
   - A Lightning node always keeps hot keys. "No hot key on the public server" is achievable. "No hot key anywhere" is not.
3. **L402 comes second, and only if there is demand.** It is the older, established HTTP-402-over-Lightning protocol (Lightning Labs). The same 402 can carry an extra `WWW-Authenticate: L402 …` header, so `lnget` and Fewsats-style clients can pay too. Clients that matter for us, such as Alby's `fetch402` and `fetchWithX402`, already speak x402 on Lightning.
4. **On-chain BTC cannot pay a single request.** The price is $0.005 (Eigenbelege) or $0.10 (Kontoauszug), which is below Bitcoin's dust limit (294 sats ≈ $0.26 at an assumed $90k/BTC) and below the miner fee. On chain is worth it only for the subscription. Issue #62 already says so. Our `onchain` scheme and `packages/onchain-pay` (with `BITCOIN` configured) can carry it later.
5. **Block's "agent chat":** we found **no** announcement around 17 Dec 2026 of a Block chat in which agents negotiate jobs and settle over Lightning.
   - The real thing is **Buzz** (github.com/block/buzz, Apache-2.0, a Nostr relay plus apps, launched July 2026).
   - Buzz runs goose, Claude Code and Codex as agents. Its code has **no payment support**: no bolt11, x402 or L402. A zaps PR was closed unmerged.
   - Buzz agents can still pay us through their MCP tools. goose documents an Alby/NWC extension.
   - Nico should share the post he saw. It may describe a roadmap or a different project.

---

## 2. Research, with sources

### 2.1 x402 and Bitcoin/Lightning

- **Spec home has moved (REAL).** The canonical x402 repo is now `github.com/x402-foundation/x402`; `coinbase/x402` is a development fork.
- **`exact` on Lightning (REAL, merged).** File: `specs/schemes/exact/scheme_exact_lnbtc.md`, merged with PR #2861 on 2026-09-23 and linked by #3578. https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_lnbtc.md
  - Networks:
    - mainnet: `lnbtc:000000000019d6689c085ae165831e93`
    - testnet: `lnbtc:000000000933ea01ad0ee984209779ba`
    - The namespace is `lnbtc`, not `bip122`.
  - `asset: "BTC"`. `amount` is a whole number of **millisatoshis** as a string. `payTo` is the receiving node's 33-byte public key in hex.
  - `extra` fields:
    - `paymentFlow: "upfront"` (required)
    - `assetTransferMethod: "bolt11"`
    - `invoice` (dynamic: a fresh one for every challenge)
    - `requestHash`, plus `requestBindingProfile` (`http:1` or `mcp:1`) and `requestBindingParams` (`{ headers: [...] }`)
  - Request binding: `requestHash = SHA-256(JCS(binding))`. The binding covers the method, the URL, `bodyHash` (SHA-256 of the raw body bytes) and the configured headers. It is also the invoice's **description hash**, so the invoice signature binds the payment to this one request.
  - Invoice expiry must equal `maxTimeoutSeconds` exactly.
  - The invoice's signing key must equal `payTo`. The resource server must have **exclusive authority to issue invoices** for that node key.
  - Payload: `{ x402Version: 2, accepted, payload: { preimage } }`.
  - The facilitator has no `/verify`, only `/settle`. Settle checks the preimage against the invoice, the payee, the amount, the expiry and the request hash. It then records `network + payment_hash` atomically in a replay store that survives restarts. It moves no money.
  - The preimage is a **bearer proof**: whoever holds it holds the payment. It must not be logged.
  - The scheme has no refunds, and overpayment buys nothing extra.
- **Other open PRs (PROPOSAL):**
  - #3688 (`@x402/lnbtc`, the TypeScript mechanism; **not on npm yet**, we checked)
  - #3727 (shared test vectors)
  - #3699 (shared receiver keys)
  - #3572 (invoice transfer method)
- **Block joins the x402 Foundation with Lightning (REAL, 2026-09-24).** No dates were given for Block's products. https://block.xyz/inside/block-joins-the-x402-foundation-to-advance-open-agentic-commerce · https://cointelegraph.com/news/block-brings-bitcoin-lightning-payments-to-x402-for-ai-agents
- **On-chain BTC in x402:** there is no scheme for it in `specs/schemes/exact`. A BIP draft for x402-style on-chain payments (bitcoin/bips#2112) was reportedly closed (PROPOSAL, UNVERIFIED). https://mirror.b10c.me/bitcoin-bips/2112/
- **Several offers in one 402 (REAL).** `accepts` lists alternatives. The client picks one and echoes it as `accepted`, and it must skip entries whose `paymentFlow` or transfer method it cannot do. So an x402 client that only does EVM simply ignores the `lnbtc` entry. https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md

### 2.2 L402

- **Spec (REAL).** https://github.com/lightninglabs/L402 (protocol, macaroon and agent specs). bLIP PR: https://github.com/lightning/blips/pull/26.
  - Challenge: `WWW-Authenticate: L402 macaroon="<b64>", invoice="<bolt11>"`.
  - Retry: `Authorization: L402 <b64 macaroon>:<hex preimage>`.
  - The macaroon identifier contains the payment hash. The server checks the macaroon's HMAC chain against its root key, then `sha256(preimage) == payment_hash`, then the caveats (`services=…`, `…_valid_until`, and so on).
- **Adoption (REAL):**
  - Aperture, the reverse proxy that Lightning Loop has used for years
  - `lightning-agent-tools` from Lightning Labs (Feb 2026): `lnget` (an L402-paying CLI over LND), aperture skills, and a read-only lightning MCP server. https://github.com/lightninglabs/lightning-agent-tools
  - Fewsats MCP (custodial, with an API key)
  - LangChainBitcoin (older)
  - A directory, satring.com, claims more than 100 live L402 services (UNVERIFIED).
- **How the two clients differ:**
  - **x402:** reads `PAYMENT-REQUIRED` (base64 JSON), picks an `accepts` entry, pays `extra.invoice`, and sends `PAYMENT-SIGNATURE` with the preimage. One payment pays for one request, and there is no reusable token.
  - **L402:** reads `WWW-Authenticate`, pays, and sends `Authorization: L402 mac:preimage`. The macaroon is a reusable credential that can be narrowed further.
  - Both need the same thing from a wallet: pay a BOLT11 invoice and return the preimage.
- **Both on one route:** the headers do not collide, so one 402 can carry `PAYMENT-REQUIRED` and `WWW-Authenticate: L402`. That is our reading of both specs; neither mentions the other. We found **no** server that serves both today.
  - Alby's `fetch402` detects L402, x402 and MPP on the client side (REAL). https://github.com/getAlby/js-lightning-tools
  - **Use two invoices.** The x402 invoice must carry the request hash as its description hash. An L402 invoice has no such rule, so it binds to the request through a caveat of our own in the macaroon (the request hash).

### 2.3 Block's agent chat (Buzz)

- **Buzz (REAL, launched 2026-07-21).** https://github.com/block/buzz, Apache-2.0, about 38k stars, last pushed 2026-12-22.
  - What it is: a Nostr relay (NIP-01/42/98/34) in Rust, with desktop, web and mobile apps (`block/buzz-app`, `block/buzz-mobile`).
  - Agents: goose, Claude Code and Codex, run through an ACP harness. Each agent has its own Nostr key (`BUZZ_PRIVATE_KEY`).
  - Plugin marketplace (REAL): a PR to `block/buzz-plugins`, `sources.txt`. https://github.com/block/buzz-plugins
  - Cross-community "Agent Listing" events: an open RFC (PROPOSAL). https://github.com/block/buzz/issues/2958
- **Payments in Buzz: none.**
  - We searched the code for bolt11 and x402 and found nothing.
  - Commits since 2026-12-10 mention no payments. The newest release, v0.5.30 (2026-11-14), mentions no Lightning.
  - The zaps PR `block/buzz-app#2481` was closed unmerged.
  - A third-party blog sees Lightning between agents on the roadmap (UNVERIFIED, not a Block statement). https://www.tftc.io/give-your-agent-a-bitcoin-wallet
- **The "17 Dec 2026" post: not found.** It may refer to Buzz plus Block's x402 Lightning work, or to something we could not find. **Nico: please send the link.**
- **Can Buzz agents call our API?** Yes, through their tools, once we take Lightning.
  - goose documents an Alby MCP (NWC) extension. https://block.github.io/goose/docs/mcp/alby-mcp
  - `@getalby/mcp` has `fetch_l402`.
  - `@getalby/lightning-tools` has `fetchWithX402` for x402 on Lightning.
  - Buzz itself would not need to change.

### 2.4 What an agent needs to pay us

1. **A Lightning payer that returns the preimage.** Any of these:
   - an NWC connection string (`nostr+walletconnect://…`, NIP-47 `pay_invoice` → `{ preimage }`) from Alby Hub or another NWC wallet
   - an LND endpoint with a pay-only macaroon (`lnget`)
   - a custodial API (Fewsats)
   - Spark/Breez SDK wallets (UNVERIFIED for L402)
   - Coinbase Agentic Wallets have **no** BTC or Lightning support that we could confirm.
2. **Decoding the invoice before paying.** Check that the amount equals `amount`, the currency is `bc`, the expiry has not passed, the signer is `payTo`, the description hash matches its own request, and the price is within its budget.
3. **The x402 glue:** base64 headers and the `accepted` echo. Alby's `fetchWithX402` does this, including the `payTo` and request-binding checks (REAL, `@getalby/lightning-tools` 10.0.0, 2026-10-30).
4. **Keeping the preimage secret** until it is sent.

Sources: NIP-47 https://github.com/nostr-protocol/nips/blob/master/47.md · Alby MCP https://github.com/getAlby/mcp · Fewsats https://github.com/Fewsats/fewsats-mcp

### 2.5 Receiving without custody, without a spending key on the API host

The API server only needs to **create an invoice with an exact amount, a description hash and an expiry**, and to learn the node's public key. It does not even need to look invoices up: the preimage is the proof.

| Option | Credential the API holds | Description hash / amount | Inbound liquidity | Ops | Verdict |
|---|---|---|---|---|---|
| **phoenixd** (ACINQ, Apache-2.0) on a separate Le Space machine | `limited-access` HTTP password; per the source it "does not have access to endpoints that allow spending" (REAL, `Api.kt`) | `POST /createinvoice` takes `descriptionHash`, `amountSat` and `expirySeconds` (REAL, read in `Api.kt`); whole sats only, which is fine | automatic from ACINQ, for a fee (fee page not readable for us: check phoenix.acinq.co/server) | small: one process and a seed backup; no bitcoind | **recommended start** |
| **LND** (own, or inside a BTCPay Server) | `invoice.macaroon`, or one baked with `invoices:read invoices:write` (REAL, lnd `docs/macaroons.md`) | `AddInvoice` with `value_msat`, `description_hash` and `expiry` | own channels: LSPS2 JIT channels (bLIP-52), Lightning Pool, or a peer | bitcoind (pruned works with CLN; LND needs a full node or Neutrino), channel management, backups | second choice; needed for Aperture/L402 |
| **CLN** | a rune limited to `method=invoice` (REAL, createrune schema) | `invoice` with `deschashonly` hashes the description we hand it (the JCS bytes) | as LND | as LND | possible |
| **BTCPay Server** | Greenfield API key with only `btcpay.store.cancreatelightninginvoice` | `POST /stores/{id}/lightning/BTC/invoices`; whether it takes a raw description hash, or only `descriptionHashOnly` over a text, needs checking (UNVERIFIED) | via its LND or CLN | the heaviest (about 100 GB pruned, about 300 GB full) | only if the server comes back anyway for on-chain BTC |
| **Alby Hub** (self-hosted, LDK) with an NWC connection | NWC with only `make_invoice` (and `lookup_invoice`) | NIP-47 `make_invoice` has `description_hash` | Alby's LSPs | adds a Nostr relay between API and node: a **new host** to name | possible |
| Custodial (hosted wallets, Fewsats, …) | an API key at a third party, who holds our money | — | — | — | **no**: custody, and possibly licensing questions for the provider |

**Privacy note for phoenixd.** ACINQ is our only channel peer, so it sees the amount, payment hash and timing of every incoming payment, though not who paid or what was bought. That goes into the privacy texts.

Sources: phoenixd https://github.com/ACINQ/phoenixd · LND macaroons https://github.com/lightningnetwork/lnd/blob/master/docs/macaroons.md · Aperture https://github.com/lightninglabs/aperture · BTCPay Lightning FAQ https://github.com/btcpayserver/btcpayserver-doc/blob/master/docs/FAQ/LightningNetwork.md · Alby Hub https://github.com/getAlby/hub · LSPS2 https://github.com/lightning/blips/blob/master/blip-0052.md

### 2.6 On-chain BTC and `packages/onchain-pay`

What exists:
- `packages/onchain-pay` already has a `BITCOIN` network.
  - It has `bip122:000000000019d6689c085ae165831e93`, dust 294, and a fee floor of 1 sat/vB.
  - It has **no ElectrumX server**: whoever runs it must name one.
- `receiveAddresses(network, xpub)` derives an address per order from a zpub, so no spending key sits on the server.
- `apps/api/src/onchain.js` runs the two-step `onchain` scheme: 402 → 202 with txid and `Retry-After` → 200 after N confirmations. It keeps a 7-day redeem window and a payment record per txid (hash of the request, amount, times). DOI uses it today, and DOI payments are switched off.

Why it fails for single requests:
- Dust limit: 294 sats ≈ $0.26 at an assumed $90k/BTC.
- A one-input payment of about 140 vB costs the payer about 140 to 1,400 sats at 1 to 10 sat/vB.
- The single prices are about 6 sats ($0.005) and about 111 sats ($0.10).
- On chain therefore cannot pay a single request at all, and on the subscription the fee is roughly the price again.
- Confirmation latency (about 10 min, 1 confirmation) is already handled by the 202 flow.

Verdict:
- **Subscription only, and later** (issue #62).
- It needs an ElectrumX of our own. Public servers would learn every order address of the xpub, and our own also takes the xpub out of third-party hands. That means running a bitcoind and ElectrumX, which is a cost decision.
- x402 has no standard scheme for it, so only our own agent and humans with a wallet would use it.

### 2.7 Price in sats, expiry, idempotency, binding

- **Price.** The published USD price (`priceFor` in `packages/pipeline/src/prices.js`) is converted to sats with the BTC/USD rate at the moment of the 402, then **rounded up to a whole sat** (phoenixd takes sats; the minimum is 1 sat). `amount` is that number of sats × 1000.
  - Example at an assumed $90k/BTC:
    - Eigenbelege $0.005 → 6 sats
    - Kontoauszug $0.10 → 112 sats
    - beide → the sum, converted once
    - a 12-month Kontoauszug subscription $1.20 → 1,334 sats
- **Rate source.** Kraken's BTC/USD ticker, which is already an outbound host (`api.kraken.com`), so no new host. Cache it for about 60 seconds. If it cannot be read, leave Lightning out of the 402 rather than guess.
  - `@le-space/rates` gives EUR day rates and booking-moment rates (Kraken trade or hourly candle, CoinGecko). Use it for the **EUR value of each sale** (VAT and invoice), taken at the payment's time and stored in the payment record with its source.
  - The live quote is a small function beside it. A `quote()` in `@le-space/rates` would be the clean place; that package lives in Le-Space/belege.
- **Production check.** Today a production build refuses any price other than the published one (`release.js`). For Lightning the published thing is the **USD** price plus the rule "converted at Kraken's rate of the moment, rounded up to a whole sat". The check becomes: USD price as published, and conversion code unchanged.
- **Expiry.** `maxTimeoutSeconds` = invoice expiry = 300 s (today's `timeoutSeconds`). Rate risk over 5 minutes is negligible.
- **Binding and idempotency.**
  - The request hash covers the body bytes and the configured headers. Body checks happen before the paywall (`app.js`), so the hash covers exactly what will be executed.
  - Bound headers: `content-type` and whatever else selects the operation; decide in step 2.
  - A paid retry may reuse its invoice. A preimage is accepted once per `network + payment_hash`, and a second use gets `duplicate_settlement`.
  - Store: one small file per payment in `PAYMENTS_DIR`, as `onchain.js` does. Contents: payment hash, request hash, msat, EUR value and source, seen and delivered times. No preimage in logs, no payer.
- **"Nothing is charged if the data cannot be read" no longer holds for Lightning.** With USDC the transfer is settled only after the documents are made. On Lightning the money moves before the request runs.
  - Do what DOI does: a payment stays **redeemable for its request for 7 days**, and the replay record is marked delivered only after a 200. A retry after a failed read gets the documents and not `duplicate_settlement`, which is safe because we are our own facilitator.
  - Refunds on request, by a Lightning invoice or address the customer sends. The terms must say so.
  - Hold invoices would keep the old promise, but they deadlock with the `upfront` flow (the client gets the preimage only when we settle), so they are not an option.
  - Agents should run the **free preview** first. `/llms.txt` already says so; make it a must for Lightning.

### 2.8 Discovery

- **x402 catalogues.** The bazaar discovery extension is already in every 402 (`describe.js`). An `lnbtc` entry in `accepts` shows up in x402scan and the like by itself.
- **L402 directories.** satring.com (UNVERIFIED) and the Lightning Labs agent tools are relevant only once we answer L402 (phase 2).
- **Buzz.**
  - A Buzz plugin that wraps the Eigenbeleg skill (`plugin/` has the Claude plugin), listed by a PR to `block/buzz-plugins`. That is a public posting, so Nico must say yes.
  - Agent listings across communities are still an RFC.
- **Nostr in general.** NIP-90 data-vending machines (paid jobs over Nostr) and NIP-89 handler announcements exist, but we did not check how they are used today. Treat as an option, not part of this plan.
- **What the texts must say once it is live:**
  - **`/.well-known/agent-registration.json`** (`agent-registration.js`): description "Paid per request with x402: USDC on NEAR, Hedera; Bitcoin over Lightning (x402 `exact` on `lnbtc:000000000019d6689c085ae165831e93`)". The `x402` service entry is unchanged. Add an `L402` service only in phase 2. The networks list is built from `payment.accepts`, so give the Lightning entry a `name` and an `asset`.
  - **`/llms.txt`.** Today it says "USDC on …" and "this API's relayer pays the gas". Add a Lightning line:
    - amount in msat, converted from USD at Kraken's rate of the 402, valid 300 s
    - `payTo` = node public key; check the invoice's signer against it and against ENS
    - `http:1` with the bound headers
    - send the raw body bytes unchanged on the retry
    - the preimage is a bearer secret
    - the payer pays the routing fees
    - run the free preview first: a payment made before a failed read stays redeemable 7 days
    - tools: `@getalby/lightning-tools` `fetchWithX402`, Alby MCP with NWC
  - **ENS `eigenbeleg.eth`** (mainnet name, so the main route). Each record change is a transaction Nico signs.
    - `x402-accepts` gains `lnbtc:000000000019d6689c085ae165831e93/BTC`.
    - New `x402-pay-to[lnbtc:000000000019d6689c085ae165831e93]` = the node's 66-hex public key.
    - Our buyer's rule "pay only the account the name states" applies as before: invoice signer = `payTo` = ENS record.
  - **NEAR market text** (`docs/market-listing.md` and the listing): the market itself pays its own way. Add one sentence that the API also takes Bitcoin over Lightning, with no change to the job flow.
  - **`GET /`, `/openapi.json`, `docs/x402.md`, `docs/api.md`, README:** list the network.
    - `gasless: false` for Lightning: routing fees are the payer's.
    - The "relayer" field does not apply.

---

## 3. Recommended architecture

```
agent ──POST /eigenbeleg──▶ API (public host, Akash/own)            Lightning node host (Le Space, not public)
      ◀─402 PAYMENT-REQUIRED─  accepts: [near USDC, hedera USDC,      phoenixd (or LND)
          (+ WWW-Authenticate:  lnbtc BTC {invoice, requestHash}]  ──createinvoice(amountSat, descriptionHash, expiry)──▶
           L402 …, phase 2)                                         ◀──bolt11, over TLS/WireGuard, limited-access pw──
agent pays the invoice over Lightning (its NWC/LND wallet) ─────────────────────────────▶ node receives, releases preimage
agent ──POST again + PAYMENT-SIGNATURE {preimage}──▶ API: recompute requestHash, check invoice + preimage locally,
                                                     record payment_hash (PAYMENTS_DIR), run, 200 + PAYMENT-RESPONSE
```

- **New `lnbtc` scheme in this server** (server and facilitator side), registered in `x402ResourceServer` like the `onchain` one. It is our own implementation of the merged spec until `@x402/lnbtc` (PR #3688) ships, then swapped.
  - We verify locally, so **no new facilitator host** is involved.
  - `@x402/core` 2.33 (in the lockfile) has `enhancePaymentRequirements`, which is where the dynamic `invoice` goes. Check `@x402/core` 2.35 for the dynamic-`extra` handling the spec asks for.
- **Receiver adapter** with one function, `createInvoice({ sats, descriptionHash, expirySeconds }) → { bolt11, paymentHash }`, plus the node pubkey from config.
  - Backends: phoenixd first, LND later.
  - The API host reaches the node over a private link (WireGuard or SSH tunnel) with TLS. The node is never exposed beside the API.
- **Keys.** The node seed lives only on the node host, with an offline backup. The API env holds `LN_INVOICE_URL`, `LN_INVOICE_PASSWORD` (limited) and `LN_PAYTO` (pubkey; read from the node at start and compared).
- **Exclusive invoice issuance.** The node serves Eigenbeleg only. The spec requires that no untrusted party can make invoices signed by `payTo`, so do not share it with BTCPay donations or other shops.
- **L402 (phase 2).** Same 402, extra header. Its own invoice (no description-hash rule), and a macaroon from a root key on the API host with caveats `services=eigenbeleg:1` and `request=<requestHash>`, valid 300 s.
  - The macaroon root key is not a spending key, but it is a secret.
  - `Authorization: L402 …` on the retry goes through the same replay store.
- **On chain (phase 3, optional).** `onchain` scheme with `BITCOIN`, subscription routes only, `xpub` orders, our own ElectrumX.

---

## 4. Steps and effort

Effort is in working days for one developer, including tests (fakes only, no real network in tests, as in `onchain-pay`).

| # | Step | Effort | Depends on |
|---|---|---|---|
| 0 | Nico's decisions (section 5) | — | — |
| 1 | Receiver adapter + phoenixd backend + fake for tests (`apps/api/src/lightning.js` or `packages/ln-pay`) | 1 | 0 |
| 2 | `lnbtc` scheme per spec: JCS request binding (`http:1`), BOLT11 decode and checks, preimage check, replay store in `PAYMENTS_DIR`, 7-day redeem on failed reads; run the spec's test vectors (PR #3727 when merged); register in `paywall.js` beside the others, also on the subscription routes | 3 | 1 |
| 3 | Price in sats: live BTC/USD from Kraken with cache, round up, leave Lightning out of the 402 when there is no rate; EUR value per sale with `@le-space/rates`; `release.js` production rule | 1 | 2 |
| 4 | Info and texts served: `GET /`, `/llms.txt`, `/openapi.json`, registration file, `gasless:false`, the ledger's `onSettled` for Lightning sales (no payer) if the Hedera ledger should list them | 1 | 2 |
| 5 | Static texts: terms and privacy on the page (DE and EN), `docs/privacy.md`, `docs/deploy.md` (outbound hosts), `docs/x402.md`, `docs/api.md`, README, skills in `plugin/` | 1 | 0 (wording), 4 |
| 6 | Our buying agent (`apps/agent/src/payer.js`): pay `lnbtc` through an NWC string (or `@getalby/lightning-tools`), check signer = ENS `x402-pay-to[lnbtc…]`, budget in sats | 1 | 2 |
| 7 | Test on Bitcoin testnet or regtest (lnbtc testnet id), then one mainnet payment from Nico's own wallet | 1 | 1–6, node running |
| 8 | Discovery: ENS records (Nico signs), check the x402scan entry, NEAR market sentence; optional Buzz plugin PR (Nico's yes) | 0.5 | 7 |
| 9 | Phase 2, L402 header, macaroon root key, caveats, tests with `lnget`/Alby `fetchWithL402` | 2 | 7, demand |
| 10 | Phase 3, on-chain BTC for the subscription (#62): `BITCOIN` in the `onchain` scheme, own ElectrumX, texts as for DOI 5a | 2 + ops | bitcoind and ElectrumX needed |

Phase 1 (steps 1–8) comes to about **10 days** plus setting up the node.

---

## 5. What Nico must decide or fund

1. **Receiver.**
   - phoenixd on which machine? A small VPS or home box, not the API host.
   - Or LND, or a BTCPay Server (bitcoind is about 100 GB pruned, about 300 GB full).
2. **Inbound liquidity cost.**
   - phoenixd: ACINQ's auto-liquidity fee plus the on-chain fee for the first channel. Check the current numbers at phoenix.acinq.co/server, which we could not read.
   - LND: channel opening fees and an LSP or Pool lease.
   - Either way, a one-off amount in the tens of thousands of sats is realistic (UNVERIFIED estimate). Nico funds it from his own wallet.
3. **Seed and backup.** Where the node's seed backup lives, and when the balance is swept.
4. **Accounting.** BTC received is an asset to book at the EUR value of the moment (Kraken, stored per sale). Confirm with the Steuerberater that sales paid in BTC and refunded in sats are fine under the same terms as USDC. The DOI rule is a template.
5. **Terms.** Is the 7-day redeem plus refund on request acceptable, instead of "nothing charged if the read fails"?
6. **L402 at all, and when?** Our recommendation: only if a buyer asks.
7. **On-chain BTC for the subscription:** yes or no. Yes means running bitcoind and ElectrumX.
8. **Public steps that need his yes:**
   - ENS record transactions
   - a Buzz plugin listing PR
   - any directory submission
   - the NEAR market text
9. **The source of the "Block agent chat, 17 Dec" post**, to check whether it is Buzz or something else.

---

## 6. Risks

- **Hot node keys.** Unavoidable with Lightning. Keep the node off the public host, hold only an invoice credential on the API, keep the balance low, and sweep.
- **ACINQ as the single peer (phoenixd).** It sees the timing and amounts of incoming payments (not the payer or the request). If ACINQ stops the service, funds are still self-custodial (unilateral close), but receiving stops until we move.
- **Liquidity and uptime.** If the node is offline or has no inbound capacity, the invoice cannot be paid. Leave `lnbtc` out of the 402 while the adapter cannot create invoices (health check at start and per request with a short timeout).
- **Spec maturity.** The scheme text is merged, but the official SDK (`@x402/lnbtc`) and the shared test vectors are open PRs, and fields may still move. Pin to the spec commit we implement, and re-test when #3688 and #3727 merge.
- **Rate.** A wrong or stale quote prices a document wrongly. Use a cache of at most 60 s and leave Lightning out on errors. The USD price stays the one published.
- **Payment before delivery.** Failed reads after payment create refund work. The free preview first and the 7-day redeem window reduce it.
- **Preimage leakage.** Whoever sees it can redeem the request once. Never log it, and keep it out of error messages.
- **Request binding mismatches.** Proxies that re-encode the body or change the URL (Akash ingress, Cloudflare) would break `bodyHash` and the URL. Reconstruct the public origin from trusted proxy headers only, and test behind the real ingress.
- **Regulatory.** Receiving self-custodially for own sales is ordinary merchant activity. Custodial receivers are excluded. No legal review was done.
- **Small amounts.** 6-sat invoices can fail on routes whose base fees exceed the amount, and payers may find them odd. Watch failure rates. A per-network price for Lightning (as Ethereum has) is possible if needed.

---

## 7. Texts and claims that change

Rule: a host the software contacts must be named in the relevant notice **before** it is contacted.

**Hosts.**
- The **web UI** offers no payment, so **its sources list (`#sources`), its CSP and privacy section 4 do not change**.
- Server side, name these in `docs/deploy.md` (outbound hosts) and in privacy section 6 of the page:
  - the Lightning node host (ours)
  - with phoenixd, ACINQ as channel peer and LSP
  - with Alby Hub and NWC, the Nostr relay
  - Kraken is already listed for rates; extend its purpose to the live quote
- If our buying agent (`apps/agent`) gets an NWC payer, its docs must name the wallet's relay, which the user picks.

**Terms (`apps/web/index.html`, DE and EN).**
- **Section 5** today:
  - names prices "in USDC", "via x402 in USDC", and "Netzwerkgebühr (Gas) trägt Le Space"
  - promises "Die Zahlung wird erst ausgeführt, wenn die Daten gelesen werden konnten; scheitert das Lesen, wird nichts abgebucht"
- Add a **section 5b "Zahlung in Bitcoin über Lightning"**, modelled on the DOI 5a text in `docs/doi-payments.md`:
  - price in BTC from the USD price at Kraken's rate when the 402 is issued, rounded up to a whole satoshi, VAT included
  - EUR conversion for the invoice at the rate of the payment's moment, source and date on the invoice
  - routing fees borne by the customer
  - the payment counts for exactly the request it was made for
  - the payment is made before the documents are made, so it stays redeemable for 7 days for the same request
  - refund if Le Space cannot deliver for reasons it is responsible for, in sats, to an invoice or Lightning address the customer names
  - overpayment and late payment (an expired invoice cannot be paid)
- Sections 6 (delivery) and 8 (defects) need the same cross-reference as DOI had.

**Privacy (page section 6, `docs/privacy.md`).**
- A Lightning payment is not on a public chain. It is routed through Lightning nodes, which see amounts and hashes but not the request.
- Our node keeps the invoice (amount, payment hash, our description hash). The API keeps the payment hash, the request hash, the amount, the EUR value and times, for the redeem window, and the booking record after it. There is no payer.
- With phoenixd, ACINQ sees incoming payments as our channel peer.
- The Hedera ledger, if Lightning sales go there: transaction = payment hash? Decide; probably "Lightning, amount, EUR value", no hash.

**Served texts.** `/llms.txt`, `GET /`, `/openapi.json`, the registration file, and the 402 (section 2.8).
- `gasless: true` and "relayer pays the gas" are true only for the USDC entries.

**ENS, the NEAR market and the README** "payments" row: name Lightning once it is live, not before.

**Claims to keep honest.**
- "Le Space never holds a customer's secret" stays true: the preimage is ours until paid.
- "No hot spending keys on servers" becomes: no spending key on the API server, and one hot Lightning node on a separate Le Space machine. Say that plainly in `SECURITY.md` and `docs/deploy.md`.
