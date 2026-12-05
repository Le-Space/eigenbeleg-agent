# The brief for the Hedera work, and how AI was used

Back to [hedera.md](hedera.md).

ETHGlobal asks that AI use is documented and that a spec and prompts the work was done from are in the repository. This is both.

## Who did what

- **The builder** (Le Space) wrote the brief below, set the scope and its order, decided what is out of scope, reviewed the pull request, created the Hedera accounts, held every key, ran everything that moves money, merged, deployed and recorded the video.
- **Claude Code** (Anthropic, model Claude Fable 5.2) wrote the code, the tests and the documents of pull request [#127](https://github.com/Le-Space/eigenbeleg-agent/pull/127) from that brief, in one session from 5 December 2026, in small commits. Each of those commits ends with `Co-Authored-By: Claude Fable 5.2`. It read the `@x402/hedera` package and the Blocky402 documentation, checked the 402 and the Mirror Node reads against the live testnet services, and never had a key.

Files written this way: `apps/api/src/hedera-ledger.js`, the Hedera parts of `apps/api/src/paywall.js`, `app.js` and `server.js`, the Hedera parts of `apps/agent/src/payer.js`, `agent.js` and `cli.js`, `scripts/hedera-setup.js`, the tests `apps/api/test/hedera-ledger.test.js` and `apps/agent/test/hedera-payer.test.js` and the Hedera tests in `paywall.test.js` and `api.test.js`, and `docs/hedera.md`, `docs/hedera-video.md` and this file.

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

## Where the work departed from the brief, and why

- **Costs are read from the chain, not written as messages.** The brief asks for every earning and spending as an HCS message. Sales are written as messages. The cost of a message is its own network fee, and a message recording that fee would cost a fee again, without end. So the ledger page takes the fees the account paid from the Mirror Node, where each is a transaction with its own HashScan link. A purchase that is not a fee can still be written as a `cost` message; the format has it.
- **Revenue is checked, not only recorded.** Beyond the brief: an entry counts as revenue only when the account's transactions show the named credit, so the agent's own entries cannot inflate its books.
- **HBAR beside USDC**, at a fixed test rate: other teams have testnet HBAR, and USDC on Hedera needs a token association on both sides first.
- **Mainnet was left out.** The Blocky402 documentation, read on 5 December, asks for an API key on mainnet and is not consistent about whether its hosted mainnet API is live.
