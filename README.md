# eigenbeleg-agent

**Self-issued receipts (*Eigenbelege*) and account statements (*Kontoauszüge*) for blockchain accounts: a paid API and a small agent that write the receipts and statements nobody else will.**

When a company pays on a blockchain, often nobody sends it an invoice: storage or compute bought from a peer-to-peer network, say, has no organisation behind it that could issue one. German bookkeeping still wants a receipt (Beleg) for every booking. For most movements the **account statement** is that receipt, as a bank statement is for a bank's fees and interest: network fees, staking rewards, own transfers, swaps and refundable deposits. Where value was **consumed** and nobody invoices, the usual answer is a **self-issued receipt** (*Eigenbeleg*): a receipt the payer writes for their own payment and signs, saying what was paid, when, to whom, how much, and why there is no receipt from the other side ([what goes on one](docs/documents.md#what-goes-on-it)).

This repository writes two documents from public blockchain data, both laid out the way a bank lays them out, as **PDF/A-2b** and **CSV** ([what they contain, and why](docs/documents.md)):

- a **self-issued receipt per transaction**: one receipt with its own number for each payment that needs one (by default only consumption: the month's consumption of Aleph credits, Filecoin Pay and Akash leases, and on NEAR, Ethereum and Base a payment to a contract that brought nothing back, found by the contract heuristic shared with Belege – `@le-space/classify`; fees, storage deposits, swaps and transfers only when asked for with `includeKinds`; the CSV gives every line's reason), with the full hash, who paid whom (full addresses), every movement of the transaction and its explorer link as a QR code;
- an **account statement** (*Kontoauszug*) per own account and period: opening balance, every booking with debit, credit and running balance, closing balance (a month's network fees, from two on, as one collective line, each fee in an annex) – **checked against the balance the chain reports** – and the sums a bookkeeper needs. Above the bookings a small diagram: the balance over the period, or, on a usage statement (*Verbrauchsauszug*: Aleph credits, Filecoin Pay), what was consumed per day and resource.

A self-issued receipt is **never an invoice**, and it is never written for someone else: the payer issues it for their own payments. Whether and up to what amount your tax adviser accepts self-issued receipts is their call.

Built by [Le Space UG](https://le-space.de). Extended at **ETHGlobal Agentic Markets** (Dec 2026) with payments and a public ledger on Hedera, and an ENS name other agents find it by: [bookkeeping for agents](#bookkeeping-for-agents-on-hedera-ethglobal-agentic-markets).

---

## Three ways to use it

**In the browser, free.** Open **https://eigenbeleg.le-space.de/ui/**, choose chain and network, enter your addresses, a month and your name and postal address, and click **Lesen und erstellen**. The page reads, values and draws everything in your browser; nothing goes to a server of ours. → [docs/web-ui.md](docs/web-ui.md)

**The hosted API, paid with x402.** For businesses (§ 14 BGB) and their agents, under the [terms of business](https://eigenbeleg.le-space.de/ui/#agb). A request without payment gets a `402` with the price:

```bash
curl -si -X POST https://eigenbeleg.le-space.de/eigenbeleg -H 'content-type: application/json' -d '{"chain":"near","network":"mainnet","addresses":["relay.aurora"],"period":{"from":"2026-11-01","to":"2026-11-01"},"payer":{"name":"Wolkenfabrik Hosting GmbH","address":"Musterstraße 1\n12345 Beispielstadt"}}'
```

The agent pays it within its budget (`npm run agent -- --api https://eigenbeleg.le-space.de …`). → [docs/api.md](docs/api.md), [docs/x402.md](docs/x402.md), [docs/agent.md](docs/agent.md)

**In the terminal, free.** The same pipeline on your machine; name and postal address stay there:

```bash
npm install
npm run local -- --chain near --network mainnet --address own-account.near --month 2026-10 --preview
```

→ [docs/local-run.md](docs/local-run.md). To see it all offline first, with no keys and no wallet: `npm test` and `npm run demo` ([what you should see](docs/agent.md#the-demo-offline-no-keys-no-wallet)).

## Bookkeeping for agents, on Hedera (ETHGlobal Agentic Markets)

An agent that earns and spends on its own account needs books somebody else can check. On Hedera this agent sells its documents through x402, pays for its own input from the same account, and keeps its **revenue and cost ledger on the Hedera Consensus Service**: `GET /ledger` lists every sale and every cost with its HashScan link and the running balance. Revenue there is only a payment the account really received; what the operator puts in counts for nothing. Everything about it, in one place: **[docs/hedera.md](docs/hedera.md)**.

- **Architecture**: buyer agent → x402 `402` on `hedera:testnet` → the Blocky402 facilitator settles the payer's transfer to the agent's account → the agent writes the sale to its HCS topic and pays that fee → the ledger page reads account and topic from the Mirror Node. [Diagram and parts](docs/hedera.md#architecture).
- **Economic model**: it sells an account statement for 0.10 USDC and self-issued receipts for 0.005 USDC a request (in testnet HBAR at a fixed test rate); each sale costs it one HCS message, about 0.006 HBAR. [The figures, and how the ledger decides what counts](docs/hedera.md#the-economic-model).
- **Setup**: `npm install`, a Hedera testnet account in `.env`, `node scripts/hedera-setup.js --create-topic`, `npm run api`. [Step by step](docs/hedera.md#setup-your-own-instance).
- **Pay it from your own agent**: one call against the test route. [How](docs/hedera.md#paying-it-from-another-agent).
- **Its name**: the agent's ENS name states what it sells, its x402 endpoint and the account it is paid on; a buyer starts from the name alone (`npm run agent -- --ens <name> …`) and pays only that account. [docs/ens.md](docs/ens.md).
- **One page**: `GET /hackathon` shows the name resolved live, the books, how to pay, the video and the source.

### Before the event / built during the event

This is a Continuity entry: it extends an open-source project that existed.

| Before the event (up to commit [`e57c8c5`](https://github.com/Le-Space/eigenbeleg-agent/commit/e57c8c5)) | Built during the event (pull request [#127](https://github.com/Le-Space/eigenbeleg-agent/pull/127)) |
| --- | --- |
| The documents and the pipeline: chain readers, account statements and self-issued receipts as PDF/A and CSV | Hedera as an x402 payment network on the test route (`@x402/hedera`, Blocky402 facilitator): USDC and testnet HBAR |
| The API with an x402 v2 paywall on `@x402/*`: USDC on NEAR, and in code on Base and Ethereum; a test route on NEAR testnet | A Hedera wallet for the buyer agent, with its own HBAR budget and HashScan links in its receipt |
| Discovery: `/llms.txt`, `/openapi.json`, the Bazaar extension in every 402, a free preview | The agent's revenue and cost ledger on the Hedera Consensus Service, checked against the Mirror Node ([`hedera-ledger.js`](apps/api/src/hedera-ledger.js)) |
| The buyer agent in `apps/agent`: a budget per payment, checks of what it bought, a `receipt.json` | `GET /ledger` and `GET /ledger.json`; [`scripts/hedera-setup.js`](scripts/hedera-setup.js) |
| The web UI, mail, subscriptions, the skills | The agent's ENS name as its business card ([`packages/ens`](packages/ens/src/index.js)): `GET /ens.json`, `--ens` in the buyer agent, payers named in the ledger by verified ENS name; `GET /hackathon` |
| | [docs/hedera.md](docs/hedera.md), [docs/ens.md](docs/ens.md), the [video shot list](docs/hedera-video.md), the [brief](docs/hedera-spec.md) |

No Hedera or ENS code existed before: `git log -S hedera -i e57c8c5` finds nothing.

**AI use.** The Hedera and ENS work (code, tests, documents) was written with Claude Code from the builder's written brief, commit by commit; each such commit says so in a `Co-Authored-By` line. The brief, who did what, and where the work departed from it: [docs/hedera-spec.md](docs/hedera-spec.md).

**Limits at the event.** Hedera payments and the ledger ran on testnet; no on-chain identity and no UCP listing. [All of them](docs/hedera.md#limits-said-plainly). **Since then:** the API takes USDC on Hedera mainnet, and the agent's books are on Hedera mainnet ([`/ledger`](https://eigenbeleg.le-space.de/ledger)); the agent is registered in the ERC-8004 Identity Registry on Ethereum as agent 58215 and on Base as agent 1242701, both owned by the same wallet and both pointing at its registration file ([docs/registries.md](docs/registries.md)); no HCS-14 identity and no UCP listing yet.

## Chains and payments

| | |
| --- | --- |
| **Chains read** | NEAR, Akash, Filecoin, Filecoin Pay, Aleph Cloud credits, Doichain, Bitcoin, Hedera, Solana, Nym (NYM, NYX); Ethereum and Base with an Alchemy key; Monero from the wallet's own export, on the web UI and with the CLI ([building blocks](docs/building-blocks.md)) |
| **Paying the API** | x402, gasless for the payer: USDC on Hedera, NEAR and Base, USDFC on Filecoin, as eigenbeleg.le-space.de offers them; Ethereum where an instance offers it ([docs/x402.md](docs/x402.md)); on the test route Hedera testnet, USDC or HBAR ([docs/hedera.md](docs/hedera.md)) |
| **Prices** | by the document asked for: the Eigenbelege 0.005 USDC per request on Hedera, NEAR and Base (0.005 USDFC on Filecoin), 0.10 USDC on Ethereum; the Kontoauszug 0.10 USDC (USDFC), 1.00 USDC on Ethereum; both (`beide`) the sum. A year's subscription is 12 × that, in USDC (a Kontoauszug, the default: 1.20 USDC, on Ethereum 12.00 USDC) ([`packages/pipeline/src/prices.js`](packages/pipeline/src/prices.js)) |

It consists of open **building blocks** (AGPL-3.0-or-later: chain readers, a neutral booking format, EUR day rates, the documents), an **HTTP API** that sells them per request, and a minimal **agent** that takes a job, checks the building block is current, pays the API within its budget, checks the result and keeps a receipt of what it bought. For a chain it cannot serve, it drafts the missing building block as a pull request with tests instead of buying anything.

## Documentation

- [docs/documents.md](docs/documents.md): what a self-issued receipt and an account statement contain, and why; currencies, English documents, the CSV.
- [docs/web-ui.md](docs/web-ui.md): the web UI, how to use it and how it is built.
- [docs/local-run.md](docs/local-run.md): the local run in the terminal, with its options.
- [docs/api.md](docs/api.md): the hosted API, every route, the request body, mail and the subscription.
- [docs/x402.md](docs/x402.md): paying with x402 on NEAR, Base, Ethereum and Filecoin (USDFC), PingPay; your own API on NEAR testnet. Hedera: [docs/hedera.md](docs/hedera.md).
- [docs/delegate-actions.md](docs/delegate-actions.md): the NEP-366 delegate action, who delegates what to whom.
- [docs/agent.md](docs/agent.md): the agent, the skills for Claude Code and other agents, the NEAR AI Agent Market, the offline demo.
- [docs/components.md](docs/components.md): what runs where, and what it talks to.
- [docs/building-blocks.md](docs/building-blocks.md): the packages, and how a new chain comes in.
- [docs/deploy.md](docs/deploy.md): running the API as a container, its environment, the test route, the hosts it calls.
- [docs/launch.md](docs/launch.md): the launch checklist for mainnet payments.
- [docs/privacy.md](docs/privacy.md): what is kept, and which hosts your browser asks.
- [docs/near.md](docs/near.md): where NEAR comes in.
- [docs/hedera.md](docs/hedera.md): payments on Hedera and the agent's public ledger; [docs/ens.md](docs/ens.md): the agent's ENS name; [docs/mcp.md](docs/mcp.md): the API as an MCP server; [docs/registries.md](docs/registries.md): how agents find it (ERC-8004 registration file, ENS profile, catalogues); [the video shot list](docs/hedera-video.md); [the brief and the AI-use note](docs/hedera-spec.md).
- [docs/limits.md](docs/limits.md): known limits.
- [docs/demo-video.md](docs/demo-video.md): the demo video's script and how it is recorded.
- [CONTRIBUTING.md](CONTRIBUTING.md): adding a chain.

## Privacy

The payer's name and address live only for the request: no database, no request bodies in the logs. The API keeps only what it was asked to keep (a subscription, a preview's logo for 24 hours), encrypted. In the web UI nothing reaches this API at all. → [docs/privacy.md](docs/privacy.md)

## Limits

What is not read yet on NEAR, how exact the EUR rate is, and how testnet receipts are valued: [docs/limits.md](docs/limits.md)

Amounts are checked where a source can be wrong: an Aleph credit purchase whose value is far from the list price is booked at the list price and marked. Aleph documents made before the fixes of [#64](https://github.com/Le-Space/eigenbeleg-agent/issues/64) can be too high and should be made again: [which ones](docs/documents.md#every-token-on-ethereum-and-base).

## Help, support and security

- Help with the page, the API or a document: eigenbeleg@le-space.de; payments, invoices and credits: support@le-space.de. What to send (and what never) is on the page: [Hilfe & Support](https://eigenbeleg.le-space.de/ui/#hilfe).
- Legal matters (invoices, defects, the provider, privacy): contact@le-space.de, as in the [Impressum](https://le-space.de/#impressum).
- Le Space never asks for a seed phrase, a passkey, a private key or a token.
- Security weaknesses: privately to security@le-space.de, never in public. The policy (process, rules, scope) is public at [eigenbeleg.le-space.de/security](https://eigenbeleg.le-space.de/security), from [`apps/api/src/security-page.js`](apps/api/src/security-page.js); [SECURITY.md](SECURITY.md) points there. The API also serves [`/.well-known/security.txt`](https://eigenbeleg.le-space.de/.well-known/security.txt).

## Licence and attribution

[AGPL-3.0-or-later](LICENSE), © 2026 Le Space UG (haftungsbeschränkt), the same licence as [Belege](https://github.com/Le-Space/belege). Every source file says so in its `SPDX-License-Identifier` line.

What this means in practice:

- **Using it** (running the demo, the agent, or generating your own self-issued receipts) puts no duty on you.
- **Changing it** is allowed; changed versions stay under the AGPL.
- **Running it as a service for others**: anyone who runs the API, changed or not, for users over a network must offer those users the complete source of the version they run, changes included (AGPL section 13). The API does this itself. `GET /` answers with a `source` link, set with `SOURCE_URL` (default: this repository). Point it at your fork if you changed something.

**The skill texts** (`plugin/skills/*/SKILL.md`) are prose, not software, and are under [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/) instead: copy them, change them, put them into your own skills or directories, as long as you name Le Space as the source ([`plugin/LICENSE.md`](plugin/LICENSE.md)). Each one says so in its `license` line. The tests under `plugin/test` and every script the skills point at stay under the AGPL.

Chain data powered by [NearBlocks.io](https://nearblocks.io) APIs. Rates from CoinGecko and Kraken. Third-party parts keep their own licences: DejaVu fonts (Bitstream Vera licence) and the CC0 sRGB profile; the npm dependencies are MIT or Apache-2.0.
