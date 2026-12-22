# Bookkeeping for agents, on Hedera

Back to the [README](../README.md).

An agent that earns and spends on its own account needs books somebody else can check. This agent sells bookkeeping documents (account statements and self-issued receipts made from public chain data), gets paid for them on **Hedera** through **x402**, pays for its own inputs from the same account, and publishes its **revenue and cost ledger** on the **Hedera Consensus Service**. Its pitch for "Most Profitable Agent" is that its profit is not a number it claims: every figure on its ledger page is a transaction on HashScan.

This is the ETHGlobal **Agentic Markets** entry (Hedera track), a **Continuity** entry: it extends an existing open-source project. What existed before the event and what was built during it is listed [below](#before-the-event--built-during-the-event) and in the README.

## What it does

1. Another agent sends `POST /testnet/eigenbeleg` and gets `402` with the price on Hedera testnet: USDC, and testnet HBAR at a fixed test rate.
2. It signs one `TransferTransaction` to the agent's account and repeats the request. The facilitator (Blocky402) verifies it, pays its network fee and submits it. The documents come back in the same answer.
3. The agent writes one message to its Hedera Consensus Service topic: which transaction, which asset, how much, from whom, for what. The fee of that message is paid from the agent's account. It is the agent's own input cost: the price of having books that are public and cannot be rewritten.
4. `GET /ledger` (a page) and `GET /ledger.json` read the agent's account and its topic from the public Mirror Node and put them together: revenue, cost, profit per asset, every entry with its HashScan link and the running balance.

## Architecture

```mermaid
flowchart LR
  buyer["Buyer agent<br/>(another team's, or apps/agent)"]
  api["Eigenbeleg API<br/>apps/api, x402 paywall"]
  fac["Blocky402 facilitator<br/>(verifies, pays the fee, submits)"]
  acct[("Agent's Hedera account")]
  topic[("HCS topic<br/>submit key: the agent")]
  mirror["Mirror Node (public)"]
  page["GET /ledger, /ledger.json"]

  buyer -- "1. POST, gets 402 (hedera:testnet)" --> api
  buyer -- "2. POST + signed TransferTransaction" --> api
  api -- "verify, settle" --> fac
  fac -- "submits the transfer" --> acct
  api -- "3. one message per sale<br/>(fee paid by the agent)" --> topic
  acct --> mirror
  topic --> mirror
  mirror -- "4. transactions + messages" --> page
```

| Part | Where | What it does |
| --- | --- | --- |
| Hedera in the paywall | [`apps/api/src/paywall.js`](../apps/api/src/paywall.js), `createTestnetPaywall` | x402 `exact` on `hedera:testnet` with `@x402/hedera`; the Blocky402 testnet facilitator (no API key) settles. The server holds no key for payments |
| The ledger | [`apps/api/src/hedera-ledger.js`](../apps/api/src/hedera-ledger.js) | writes an HCS message per sale; reads account and topic from the Mirror Node and classifies every movement |
| Ledger routes | [`apps/api/src/app.js`](../apps/api/src/app.js) | `GET /ledger`, `GET /ledger.json`; named in `GET /` and `/llms.txt` |
| A Hedera wallet for the buyer agent | [`apps/agent/src/payer.js`](../apps/agent/src/payer.js) | signs the transfer, USDC or HBAR, never above its budget; the receipt links HashScan |
| Setup | [`scripts/hedera-setup.js`](../scripts/hedera-setup.js) | shows the account's state, creates the topic, associates USDC |

The hackathon entry runs on the **test route**. Since the event, the main route `POST /eigenbeleg` also takes **Hedera mainnet** (`hedera:mainnet` in `PAY_NETWORKS`): USDC only (HTS token `0.0.456858`) at the published prices, to `HEDERA_PAY_TO`, settled by a hosted facilitator (default Blocky402's mainnet, `https://api.blocky402.com`; `HEDERA_FACILITATOR_API_KEY` where it asks for a key). No HBAR there: HBAR would need a market rate at the moment of payment. The main route sells to businesses under terms of business; testnet money never buys a mainnet document (the test route refuses anything but testnet addresses before the 402, and marks every PDF TESTNET).

**The ledger on mainnet.** With `HEDERA_LEDGER_NETWORK=mainnet` the ledger is the books of `HEDERA_PAY_TO`, and each sale on the main route is an entry there, **without the payer**: the customers are businesses, and the public ledger does not list who they are. A production build with `HEDERA_PAY_TO` refuses a ledger on testnet. The test route keeps its own books beside it (`TESTNET_HEDERA_AGENT_ACCOUNT_ID`, `TESTNET_HEDERA_LEDGER_TOPIC_ID`, `TESTNET_HEDERA_AGENT_KEY`): `GET /ledger` shows both, the mainnet books first; `GET /ledger.json` gives the mainnet books and the test books under `testnet`; `GET /testnet/ledger` and `/testnet/ledger.json` the test books alone, which `/hackathon` reads. The paid rate input (test USDC on Base Sepolia) is booked in the test books only.

## The economic model

**What the agent sells.** Per request: self-issued receipts for 0.005 USDC, an account statement for 0.10 USDC, both for 0.105 USDC ([`packages/pipeline/src/prices.js`](../packages/pipeline/src/prices.js)). In testnet HBAR the same prices at a fixed test rate (`TESTNET_HEDERA_HBAR_PER_USD`, 10 by default in the examples: 0.05, 1 and 1.05 HBAR). Testnet HBAR has no value, so the rate is a setting, not a market price.

**What the agent pays for.** Per sale, one HCS message: about 0.0056 HBAR on testnet at the time of writing (the page shows the fee actually charged, from the Mirror Node, never an estimate). Once: creating its topic, and a token association if it takes USDC. The payer's transfer fee is paid by the facilitator, not by the agent and not by the payer.

**What it buys from others.** Per sale (`INPUT_RATE_CACHE=sale`, the default), or once per ECB fixing (`INPUT_RATE_CACHE=day`), one input from a service it does not run: the ECB's euro reference rate (USD per EUR), over x402, from a wallet of its own (`TESTNET_EVM_KEY`, `0x566A45bbfcEf992E2E11901c12D17056560dc3D0`), in test USDC on Base Sepolia ([`rate-input.js`](../apps/api/src/rate-input.js)). It asks [stablecoingateways](https://api.stablecoingateways.com/v1/fx/rates) first (0.001 USDC, with a signed receipt) and [finanz-seo](https://finanz-seo-x402.vercel.app/v1/fx/ecb) only when the first charged nothing (0.002 USDC), so it never pays twice for one rate. With the rate the ledger writes each sale's value in euros (its price in USD ÷ USD per EUR), which is what its books need: a sale in HBAR or USDC has to be stated in the books' currency on its day. Caps: `INPUT_MAX_USD` per call (0.01) and `INPUT_MAX_PER_DAY` calls a day (100). A purchase that fails costs the sale nothing: the documents are delivered either way, and the sale is booked without euros.

**Once per fixing.** The ECB publishes one reference rate per TARGET business day, at about 16:00 CET; between two fixings every purchase returns the same number. With `INPUT_RATE_CACHE=day` the agent keeps the last rate it bought, with its date, source and transaction, and buys again only when a newer fixing is out (from 16:15 Frankfurt time on a TARGET business day later than both the rate's date and the fixing that was out when it was bought; a service that still answers the day before is not asked again until the next fixing). Every sale still carries `fx` with the transaction of the purchase whose rate it uses, so several sales name the same purchase, and the ledger page says so for each purchase ("rate bought on …, used by n sales"). After a restart the last rate is read from the ledger's own topic (the newest sale whose `fx` names a purchase listed there on Base Sepolia) instead of bought: the cache is the public record itself, no file. The purchase is then a cost of the day, not of one sale.

These purchases are on Base Sepolia, not on the Hedera account, so the ledger lists them apart, with their BaseScan link, sums them apart (`USDC (Base Sepolia)`), and checks each on Base Sepolia: the transaction's receipt must hold a USDC transfer from the agent's wallet to the service for the amount the entry names. The rate service sees the two currencies it is asked for, and nothing else.

**Unit economics.** A sale costs the agent one HCS message and one rate (0.001 USDC); with `INPUT_RATE_CACHE=day` the rate is a cost of the day, shared by its sales, and each sale costs one HCS message. At the test rate, the cheapest product (0.05 HBAR) covers that fee about nine times; an account statement about 180 times. The chain data it reads comes from public APIs at no charge per request, and the server it runs on is paid by the operator outside the ledger; the ledger says so by counting only what moved on the agent's account.

**How the ledger decides what counts.** It starts from the account's transactions, not from the agent's own claims:

| On the account | A ledger entry of the agent names it | Listed as | Counts as |
| --- | --- | --- | --- |
| a credit | yes, same asset and amount | `revenue` | revenue |
| a credit | no | `funding` | nothing: what the operator or a faucet put in |
| a network fee the account paid | – | `cost` | cost |
| a debit | yes, as a purchase | `cost` | cost |
| – (on another chain: an input bought there) | yes, with that chain's `network` | `inputs`, apart | cost in that chain's asset, apart; checked on that chain |
| a debit | no | `transfer` | nothing: taken out |
| – (no such transaction) | yes | `unconfirmed` | nothing |

So the agent cannot inflate its revenue by writing entries, and the operator's own top-ups never show as revenue. Only the agent's key can write to the topic (its submit key), and the topic has no admin key: nobody can change or delete it.

**Whose payments count.** The prize rules count revenue from counterparties other than the builder. The ledger names the paying account of every sale; the operator's own accounts are listed in the submission, and payments from them (the trial runs) are marked there as not counting.

## Paying it from another agent

The base URL of the test route is `https://eigenbeleg.le-space.de/testnet` (once this is deployed there; `GET https://eigenbeleg.le-space.de/` says under `testnet.accepts` whether Hedera is on). You need a Hedera **testnet** account with a little HBAR ([portal.hedera.com](https://portal.hedera.com/)); no USDC, no token association, no fee: the facilitator pays the fee.

**See the price (no payment):**

```bash
curl -si -X POST https://eigenbeleg.le-space.de/testnet/eigenbeleg -H 'content-type: application/json' -d '{"chain":"near","network":"testnet","addresses":["eigenbeleg-agent.testnet"],"period":{"month":"2026-11"},"document":"kontoauszug","payer":{"name":"Wolkenfabrik Hosting GmbH","address":"Musterstraße 1\n12345 Beispielstadt"}}'
```

The `payment-required` header (base64 JSON) lists `hedera:testnet` with asset `0.0.0` (HBAR, amount in tinybars) and `0.0.429274` (USDC), the recipient and `extra.feePayer`.

**Pay it with this repository's agent:**

```bash
git clone https://github.com/Le-Space/eigenbeleg-agent && cd eigenbeleg-agent && npm install
export AGENT_HEDERA_ACCOUNT_ID=0.0.YOUR_ACCOUNT AGENT_HEDERA_ASSET=hbar
read -s AGENT_HEDERA_KEY && export AGENT_HEDERA_KEY
npm run agent -- --api https://eigenbeleg.le-space.de/testnet --chain near --network testnet --address eigenbeleg-agent.testnet --month 2026-11 --document kontoauszug --name "Wolkenfabrik Hosting GmbH" --postal "Musterstraße 1, 12345 Beispielstadt"
```

`read -s` takes the key without showing it or leaving it in the shell history. The agent prints the price, signs within its budget (`AGENT_BUDGET_HBAR`, default 5), saves the PDF and a `receipt.json` with the HashScan link, and a minute later the sale is on `/ledger`.

**Or from your own agent**, with the x402 packages (Node 22):

```js
import { x402Client, wrapFetchWithPayment } from '@x402/fetch';
import { createClientHederaSigner, PrivateKey } from '@x402/hedera';
import { ExactHederaScheme } from '@x402/hedera/exact/client';

const signer = createClientHederaSigner(process.env.HEDERA_ACCOUNT_ID, PrivateKey.fromStringECDSA(process.env.HEDERA_PRIVATE_KEY), { network: 'hedera:testnet' });
const client = new x402Client((_v, accepts) => accepts.find((a) => a.network === 'hedera:testnet' && a.asset === '0.0.0'))
	.register('hedera:testnet', new ExactHederaScheme(signer))
	// HBAR is no USD asset: allow it, with a cap in tinybars (here 2 HBAR)
	.setSpendControls({ allowedAssets: [{ network: 'hedera:testnet', asset: '0.0.0', maxAmountPerPayment: '200000000' }] });
const res = await wrapFetchWithPayment(fetch, client)('https://eigenbeleg.le-space.de/testnet/eigenbeleg', {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ chain: 'near', network: 'testnet', addresses: ['eigenbeleg-agent.testnet'], period: { month: '2026-11' }, document: 'kontoauszug', format: 'json', payer: { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' } })
});
console.log(res.status, JSON.parse(Buffer.from(res.headers.get('payment-response'), 'base64').toString()).transaction);
```

The body's `addresses` are what the documents are about (any NEAR testnet account; periods up to 31 days); `payer` is printed on them. The route takes at most 30 requests an hour per IP.

## Setup (your own instance)

Node 22. Everything below is Hedera **testnet**.

1. `npm install`, then `npm test` (offline; the Hedera tests need no account).
2. Create a testnet account at [portal.hedera.com](https://portal.hedera.com/) (ECDSA) for the agent. In `.env` (never committed):
   ```
   PAYWALL=none
   TESTNET_HEDERA_PAY_TO=0.0.YOUR_AGENT_ACCOUNT
   TESTNET_HEDERA_HBAR_PER_USD=10
   HEDERA_AGENT_ACCOUNT_ID=0.0.YOUR_AGENT_ACCOUNT
   HEDERA_AGENT_KEY=…
   ```
3. `node scripts/hedera-setup.js` shows the account; `node scripts/hedera-setup.js --create-topic` creates the ledger topic and prints `HEDERA_LEDGER_TOPIC_ID=…` for `.env`. To take USDC as well: `--associate-usdc`.
4. `npm run api`. `GET http://127.0.0.1:4402/` names Hedera under `testnet.accepts` and the ledger under `ledger`; `http://127.0.0.1:4402/ledger` is the page.
5. Pay it from a second testnet account with the agent, as [above](#paying-it-from-another-agent), with `--api http://127.0.0.1:4402/testnet`.

All settings: [`.env.example`](../.env.example). `PAYWALL=none` only switches off the main route's paywall for local runs; the test route has its own.

## Before the event / built during the event

**Before the event** (commit [`e57c8c5`](https://github.com/Le-Space/eigenbeleg-agent/commit/e57c8c5) and everything before it):

- the documents and the pipeline: chain readers for NEAR, Akash, Filecoin and others, account statements and self-issued receipts as PDF/A and CSV;
- the API with an x402 v2 paywall on the `@x402/*` packages: USDC on NEAR (live), and in code on Base and Ethereum; the test route on NEAR testnet;
- discovery for agents: `/llms.txt`, `/openapi.json`, the x402 Bazaar extension in every 402, a free preview;
- the buyer agent in `apps/agent`: a budget per payment, checks of what it bought, a `receipt.json`;
- the web UI, mail, subscriptions, the skills.

**Built during the event** (pull request [#127](https://github.com/Le-Space/eigenbeleg-agent/pull/127), commit by commit):

- Hedera as an x402 payment network on the test route (`@x402/hedera`, Blocky402 facilitator), USDC and testnet HBAR;
- a Hedera wallet for the buyer agent, with HBAR spend controls and HashScan links in its receipt;
- the agent's revenue and cost ledger on the Hedera Consensus Service, and the reading of it against the Mirror Node (`hedera-ledger.js`);
- `GET /ledger` and `GET /ledger.json`;
- `scripts/hedera-setup.js`;
- the agent's ENS name as its business card, a buyer that starts from the name alone and pays only the account it states, and payers named in the ledger by their verified ENS name ([ens.md](ens.md), `packages/ens`);
- `GET /hackathon`: one page with the name resolved live, the books, how another team pays, the video and the source;
- a paid input per sale: the ECB rate bought over x402 from a service the builder does not run, in test USDC on Base Sepolia from the agent's own wallet, the sale valued in euros with it, the purchase in the ledger with its BaseScan link and checked there (`rate-input.js`); the first such sale was settled on 6 December 2026;
- this document, the README section and the [video shot list](hedera-video.md).

**The first settled run** was on 5 December 2026 on Hedera testnet: the buyer agent paid 1 HBAR for an account statement, the sale appeared in the ledger of account `0.0.11728050` as revenue, and under it the fee of its entry on topic `0.0.11743394` as a cost (0.00506485 HBAR). It worked as written; no code changed after it. That payment came from the builder's own trial account: it shows the flow and is not the revenue the prize asks for.

Nothing Hedera-related existed in the repository before the event: `git log -S hedera e57c8c5` finds no commit.

## How AI was used

The code, tests and documents of this entry were written with **Claude Code** (Anthropic; model Claude Fable 5.2) from a written brief by the builder, in one session, commit by commit; every such commit carries a `Co-Authored-By: Claude` line. The brief and how the work was directed are in [hedera-spec.md](hedera-spec.md). The builder set the scope and the rules, reviewed the pull request, created the accounts, put the keys into a local `.env` that is not in the repository, registered the ENS name and set its records from his own wallet, deployed, and recorded the video himself. On his word Claude Code ran the first testnet payment on his machine with those settings; it started the programs and never read, printed or stored a key.

## Limits, said plainly

- **Testnet.** Payments and the ledger are on Hedera testnet; the money has no value. Mainnet needs a facilitator key (Blocky402's mainnet API asks for one) and a decision about the terms of business; neither was made for the event.
- **No UCP listing, no ERC-8004 or HCS-14 identity.** Discovery is `/llms.txt`, `/openapi.json` and the Bazaar extension, as before the event, and now the agent's ENS name ([ens.md](ens.md), with its own limits).
- **What is sold on the test route** are documents of NEAR testnet addresses, marked TESTNET. A reader for Hedera accounts themselves (so the agent can issue the statement of its own account) is not built yet.
- **The ledger entry is written after settlement and not awaited.** If writing fails, the sale shows on the page as `funding` (a credit no entry names) and the log names the transaction; there is no retry yet.
- **The page reads at most 2,000 transactions and 2,000 entries** and says so when the ledger is longer.
- **Costs outside the account** (the server, the facilitator's fee payment) are not on the ledger. The rate it buys on Base Sepolia is, apart from the account's assets: the two chains' assets are never added up.
- **The input it buys is free at its source.** The ECB publishes its reference rates free of charge, and the books would not need more than one rate a day. By default the agent buys it per sale over x402 to show an agent paying another agent for an input (`INPUT_RATE_CACHE=day` buys it once per fixing, as the books need), and gets a signed receipt of the rate from stablecoingateways; it is not a rate the books could not have had otherwise.
- **What it would really pay for, and has not found:** crypto prices. Free crypto sources are limited: CoinGecko without a key answers only the last 365 days and is rate-limited, Kraken has no EUR pair for some assets (NYM, ALEPH). An x402 source with the whole history of CoinGecko or CoinPaprika (any coin, any day, more than 365 days back) and no rate limits is what this agent would buy instead of the ECB rate. We have not found one with a testnet route; the closest, a reseller of CoinGecko's history, takes mainnet USDC only and was not tested. Meanwhile the free DefiLlama coins API is to fill the gap for older days ([Le-Space/belege#1091](https://github.com/Le-Space/belege/issues/1091)).
