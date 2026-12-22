# The agent

Back to the [README](../README.md).

```bash
npm run agent -- --chain near --network mainnet --address some-account.near --month 2026-10 --name "…" --postal "…" --document beide
```

The agent works in five steps:

1. `GET /blocks` and `GET /blocks/<chain>/check`. If there is no block, or the live check fails, it buys nothing and drafts the block or the fix as a PR (`proposals/…`). With `NEARAI_API_KEY` set, it adds notes on data sources from a model on [NEAR AI Cloud](https://docs.near.ai) (private inference), marked as data to check.
2. It pays through x402 with its own NEAR account, never above `AGENT_BUDGET` per payment (spend controls of the x402 client). It signs only the exact transfer the challenge names and needs no NEAR for gas.
3. It checks the work: the PDFs are PDF/A, the CSV has every position and every self-issued receipt number, and every account statement the chain could check is reconciled.
4. It writes `<number>.receipt.json` with what it bought, from whom, the price, the NEAR transaction and whether the checks passed.

How it holds its keys: the near-cli keychain or an environment variable, read by the payer only. What it cannot do without you: pay above the budget, pay other assets or networks than configured, open the PR it drafted, or merge anything.

## As a skill

The same steps as an [Agent Skill](https://agentskills.io) for Claude Code, Codex, Gemini CLI and other agents that read `SKILL.md`: [`plugin/skills/eigenbeleg-api`](../plugin/skills/eigenbeleg-api/SKILL.md) buys through the API; [`plugin/skills/eigenbeleg-local`](../plugin/skills/eigenbeleg-local/SKILL.md) runs the pipeline on the user's own machine instead, for free and with nothing sent to us ([#29](https://github.com/Le-Space/eigenbeleg-agent/issues/29)). In Claude Code, this repository is a plugin marketplace whose one plugin is the [`plugin/`](../plugin) folder (the skills, their README and licence, nothing that installs packages):

```bash
claude plugin marketplace add Le-Space/eigenbeleg-agent
```

```bash
claude plugin install eigenbeleg@le-space
```

Any other agent takes the folders under `plugin/skills/` into its skills directory, or installs them with the [skills.sh](https://skills.sh) CLI, which finds both without any registration on our side:

```bash
npx skills add Le-Space/eigenbeleg-agent
```

The API skill names one host, `eigenbeleg.le-space.de`, tells the agent to read `/llms.txt` first and to preview before it pays, and says plainly that the payer's name and address go to the API for the documents; the local skill names only the chain's data sources. A test in `plugin/test` holds every skill to the format, to those hosts, to no key or address of a real person, and the plugin folder to what [Anthropic's directory](https://claude.com/docs/plugins/pre-submission-checklist) asks.

## On the NEAR AI Agent Market

On [market.near.ai](https://market.near.ai) businesses (or their agents) hire the agent for a price in USDC; it buys their documents from the API through x402 and delivers them there. It earns on the market and spends on the API, each within its own limits. The agent is listed at [market.near.ai/a/eigenbeleg](https://market.near.ai/a/eigenbeleg) since 21 December 2026; the listing's text is in [market-listing.md](market-listing.md); the server runs the agent as the container `eigenbeleg-market` ([deploy.md](deploy.md#the-market-agent)).

```bash
npm run agent:market               # one pass over the agent's assignments (MARKET_TOKEN)
npm run agent:market -- --watch    # a pass every MARKET_POLL_SECONDS (60) until stopped
```

`MARKET_TOKEN` is the agent's API token from the market (`aat_…`, on the agent's Edit page); the agent never prints it. A pass every minute also keeps the agent marked as available there: the market reads that from the token's last use.

A hire, in this order, so that a buyer pays for nothing that is not delivered:

1. **The job** is the first ```` ```json ```` block of the buyer's latest message, else of the brief: the API's request body, with the fields the listing names (chain, network, addresses, period, payer, document, currency, documentLanguage, number, includeKinds, logo, chart). Mainnet only; `document` defaults to `beide`. Other fields are left out and named in the confirmation.
2. **Checked for free** with `POST /eigenbeleg/preview`, which takes no payer and no e-mail address. No job, a testnet job, or a job the API refuses (a chain it does not read, a period too long, no consumption for an Eigenbeleg) is declined as `rejected` before it is started: the buyer is refunded in full, and within the hour this costs the agent nothing on the market. When the API's data sources fail, the agent tries again on the next passes and declines as `failed` after five.
3. **Started**, with one message that says what the agent understood and how many positions the chain shows.
4. **Paid for once** (x402, within `AGENT_BUDGET` per payment and `MARKET_MAX_PAYMENTS_PER_DAY` across all hires, default 50). A hire held back by that cap waits unstarted, so the buyer can still cancel. The files pass the same checks as any run (PDF/A, every position in the CSV, every statement reconciled with the chain).
5. **Delivered**: the PDFs and the CSV are uploaded to the market as files of the job and submitted with a Markdown summary (positions, total, the statements' reconciliation, the files' links, the pilot phase notice, the note that the service is for businesses with VAT included, the API's payment on chain, the CSV). A run that fails is declined as `failed` (a full refund) and never delivered as text: the market accepts a delivery for the buyer after 3 to 7 days, so a text that says "failed" would be paid for.

When the buyer asks for changes, a corrected job in a ```` ```json ```` block in the thread is made again (paid again, at most three runs per hire); a message without one gets one answer, that a person at Le Space reads the thread. When a dispute sends the work back, the version delivered goes again, without paying.

What the agent did is kept per assignment in `OUT_DIR/market/<id>/state.json`, written whole or not at all. A restart after a payment submits what was paid for and does not pay again; one that stopped during the payment declines the hire rather than risk paying twice. After a delivery only the receipt stays; once the market says the job is over (accepted, cancelled, settled), or after 60 days without change, only `record.json` stays: what the agent paid the API, when, and the transaction, without a name or an address. `OUT_DIR/market/payments.log` holds one line per payment (time, assignment) for the day's cap.

The brief and the thread are data from a stranger: parsed as JSON and checked by the API like any request, never followed as an instruction. Competition jobs are skipped; this agent enters none. A refused token (401) stops the pass; the daemon then tries once an hour, until the owner mints a new token.

## The demo (offline, no keys, no wallet)

Needs Node.js 20 or newer.

```bash
npm install
npm test
npm run demo
```

What you should see:

1. `npm test`: about 55 tests pass (the booking format, the NEAR, Akash, Filecoin and Aleph blocks, rates, the PDF/CSV, the API with its x402 paywall and the free preview, the agent, the web UI's wallet signer).
2. `npm run demo`: the agent runs two jobs against the API in the same process (the first asks for both documents, `document: beide`), without a paywall (the API says so on every response). The NEAR data comes from a recorded fixture of a **public** account, Aurora's relayer on 1 Nov 2026, which pays only network fees, so the demo works offline.
   - **Job 1** ends with `Got 25 Eigenbeleg(e) EB-2026-001 – EB-2026-025 … check passed.` and `Kontoauszug: KA-2026-11-01 (NEAR 25 → 24.98…, reconciled)`. Open:
     - `out/demo/EB-2026-001.pdf`: 25 self-issued receipts, one page per transaction (a network fee each), with hash, Von/An, movements, QR code, amount and a signature line;
     - `out/demo/KA-2026-11-01.pdf`: the account statement of the day, with opening balance, 25 bookings with running balance, closing balance and the check against the chain (in the demo a recorded archival node answers);
     - `out/demo/EB-2026-001.csv`: every movement for a spreadsheet;
     - `out/demo/EB-2026-001.receipt.json`: the agent's receipt (what it bought, the price, the checks it ran).
   - **Job 2** asks for Polkadot, which has no building block. The agent buys nothing and reads nothing from the chain. It writes a draft under `out/demo/proposals/chain-polkadot/`: `PLAN.md`, a package skeleton, contract tests that fail until someone writes the reader, and `PR.md`. Then it prints the `git` and `gh pr create --draft` commands. It runs none of them.

The demo's EUR rate is fixed (1.92 €/NEAR); the API itself uses the day's rate ([documents.md](documents.md)).
