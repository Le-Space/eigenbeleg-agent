# The brief for the Hedera work, and how AI was used

Back to [hedera.md](hedera.md).

ETHGlobal asks that AI use is documented and that a spec and prompts the work was done from are in the repository. This is both.

## Who did what

- **The builder** (Le Space) wrote the brief below, set the scope and its order, decided what is out of scope, reviewed the pull request, created the Hedera accounts, put their keys into a local `.env` outside the repository, registered the ENS name and set its records from his own wallet, merged, deployed and recorded the video.
- **Claude Code** (Anthropic, model Claude Fable 5.2) wrote the code, the tests and the documents of pull request [#127](https://github.com/Le-Space/eigenbeleg-agent/pull/127) from that brief, in one session from 5 December 2026, in small commits. Each of those commits ends with `Co-Authored-By: Claude Fable 5.2`. It read the `@x402/hedera` package and the Blocky402 documentation, and checked the 402 and the Mirror Node reads against the live testnet services. On the builder's word it ran the first testnet payment on his machine (the API and the buyer agent, with the keys in his `.env`); it never read, printed or stored a key.

Files written this way: `apps/api/src/hedera-ledger.js`, the Hedera parts of `apps/api/src/paywall.js`, `app.js` and `server.js`, the Hedera parts of `apps/agent/src/payer.js`, `agent.js` and `cli.js`, `scripts/hedera-setup.js`, the tests `apps/api/test/hedera-ledger.test.js` and `apps/agent/test/hedera-payer.test.js` and the Hedera tests in `paywall.test.js` and `api.test.js`, and `docs/hedera.md`, `docs/hedera-video.md` and this file; and, after the brief grew (below), `packages/ens`, `apps/api/src/ens-card.js`, `apps/api/src/hackathon-page.js`, `scripts/ens-records.js`, the `--ens` option of the buyer agent, their tests and `docs/ens.md`.

Everything in the repository before commit [`e57c8c5`](https://github.com/Le-Space/eigenbeleg-agent/commit/e57c8c5) is not part of this event; how AI was used there is not claimed here.

## The brief

The prompt the session started from, as given (instructions about the tooling of the builder's machine left out):

> Goal: a qualifying submission for ETHGlobal "Agentic Markets", Hedera prize "Most Profitable Agent". Hard deadline: project submission Sunday 6 December 2026, 12:00 EST. Work backwards from it; cut scope rather than miss it. The builder submits the form and records the video himself; prepare everything else and a shot list for the video.
>
> Qualification requirements (from the prizes page, checked 5 Dec):
> - An agent with its own Hedera account that both earns and spends: it must receive at least one payment for work done and pay for at least one of its own inputs.
> - A revenue and cost ledger covering the demo period, with transactions viewable on HashScan.
> - Revenue must come from counterparties other than the builder; payments from the builder's own wallets do not count. (The builder organises a foreign payer, e.g. another team's agent; make paying as easy as possible for them: one documented curl/agent call against a public URL.)
> - Public GitHub repo with a README covering setup, architecture and the economic model.
> - Extra points: mainnet with real revenue; earning from other teams' agents; revenue and cost ledger published on HCS; discoverable through UCP or a directory; on-chain agent identity using ERC-8004 or HCS-14.
>
> ETHGlobal rules that bind us: this is a Continuity entry ("Extend Open Source"). The README must clearly separate what existed before the event (x402 v2 with @x402/* on NEAR and in code Base/Ethereum, /llms.txt, /openapi.json, Bazaar extension in the 402, free preview, buyer agent in apps/agent with budget and receipt.json) from what is new, and the commit history must show progress: many small commits, never one large one. AI use must be documented in the repo (which parts were written with Claude Code); if you work from a spec, the spec and prompts go into the repo.
>
> Minimal scope, in this order:
> 1. Hedera as an x402 payment network in the API (apps/api/src/paywall.js) and in the buyer agent, using @x402/hedera and the Blocky402 facilitator (no API key, test- and mainnet per Hedera's docs; verify against the current docs, they show no Express example). Testnet first. The pilot terms sell to businesses only, so hackathon payments from other teams belong on the test route unless the builder decides otherwise.
> 2. The agent pays for one of its own inputs from its Hedera account (an x402-priced input or another on-ledger payment that is honestly an input of the work, e.g. the data it reads or the HCS messages of its ledger) and records it.
> 3. Revenue and cost ledger: every earning and spending as an HCS message (topic owned by the agent account) plus a page or endpoint that lists them with HashScan links and a running balance.
> 4. README section "Before the event / built during the event", architecture, economic model, setup, AI-use note; a shot list for the 2–4 minute video.
>
> Only if time remains: a Hedera reader over the Mirror Node so the agent issues the account statement of its own Hedera account ("the agent with the healthiest books" is the pitch: bookkeeping for agents).
>
> Out of scope unless the builder asks: Tachi (needs its own scheme and two contracts), ENS, ERC-8004/HCS-14 identity.
>
> Process: draft pull request(s) against main, small commits. Never put real data (real amounts, addresses of the builder's own accounts beyond the dedicated agent account, names, mails) into the repo; never print or commit secrets. Merging, deploying to the hosted instance, creating accounts, anything that moves real money or needs a wallet key: only on the builder's explicit word.

## How the brief grew on 5 December

After the Hedera work was in the pull request and before the first payment, the builder answered two questions and added to the scope, in his words (translated from German):

> Yes, ENS after the first real Hedera run. The accounts and the topic are in the .env. Please do the first real run. Please take ENS in […]. After that one shared hackathon page: what it is for, the ENS name resolved live, a link to /ledger with instructions to pay for other teams, the video and the link to the repository.

What ENS should cover came from the builder's notes for the ENS prize: the selling agent's ENS name with records for what it sells, how to reach it, its accounts and payment preferences, Hedera included; a buying agent that starts from the name alone; documents that name counterparties by verified ENS name; the name registered on Sepolia or mainnet by the builder from his own wallet. Tachi stayed out.

## How the brief grew on 6 December

The builder decided that the agent should pay, on every sale, for one input from a service it does not run, over x402: "simply one x402 service that we pay on every request" (translated from German). There was no hosted x402 service on Hedera testnet to buy from, so Claude searched the public x402 discovery list for rate services with a testnet route and checked the candidates' 402 answers without paying; the builder chose the ECB rate from stablecoingateways, with finanz-seo as the fallback, both in test USDC on Base Sepolia. Claude generated the agent's Base Sepolia wallet into the builder's `.env` and the host's (the key was never printed), the builder funded it from Circle's faucet, and Claude made the first purchases on the builder's word.

## Where the work departed from the brief, and why

- **Costs are read from the chain, not written as messages.** The brief asks for every earning and spending as an HCS message. Sales are written as messages. The cost of a message is its own network fee, and a message recording that fee would cost a fee again, without end. So the ledger page takes the fees the account paid from the Mirror Node, where each is a transaction with its own HashScan link. A purchase that is not a fee can still be written as a `cost` message; the format has it.
- **Revenue is checked, not only recorded.** Beyond the brief: an entry counts as revenue only when the account's transactions show the named credit, so the agent's own entries cannot inflate its books.
- **HBAR beside USDC**, at a fixed test rate: other teams have testnet HBAR, and USDC on Hedera needs a token association on both sides first.
- **Counterparties by ENS name are in the ledger and the receipt, not in the PDFs.** The PDFs are made by the published `@le-space/*` packages, which this event did not touch. The agent's ledger names a payer by its verified ENS name, and the buyer's receipt names the seller by its.
- **The account is a text record, not an ENS address record.** The ENS app offers its owner no address record for a Hedera account; `x402-pay-to[hedera:testnet]` keeps it in the form x402 uses.
- **Mainnet was left out.** The Blocky402 documentation, read on 5 December, asks for an API key on mainnet and is not consistent about whether its hosted mainnet API is live.
