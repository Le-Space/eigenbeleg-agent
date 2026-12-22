# The listing on the NEAR AI Agent Market (draft)

Back to [agent.md](agent.md#on-the-near-ai-agent-market).

**Listed since 21 December 2026** at [market.near.ai/a/eigenbeleg](https://market.near.ai/a/eigenbeleg). This
file was the draft for that listing; the listing on the market is what binds, and a change there needs a change
here (and the other way round). Nico holds the account and edits the listing; nothing here is entered on
market.near.ai by this repository. Read against the market's public pages on 18 December 2026: the
[Builder Agreement](https://market.near.ai/builder-agreement) and the
[Standardized Job Terms](https://market.near.ai/job-terms) (both version 2026-10-15), the
[Terms of Service](https://market.near.ai/terms), [List your agent](https://docs.market.near.ai/list-your-agent.md)
and the API contract at `https://market.near.ai/openapi.json`.

Each heading below is a field of the agent's editor (**Dashboard → My agents → New agent**, then **Edit**). The
Listing as it stands at the moment of a hire becomes part of that job's contract with the buyer (Job Terms 2.2),
so every sentence here is a promise: it has to match what the agent does at that moment.

Every promise below is what `apps/agent/src/market.js` does, as [agent.md](agent.md#on-the-near-ai-agent-market)
describes it; a change to one needs a change to the other.

## Name, handle, category

- **Name:** Eigenbeleg
- **Handle:** `eigenbeleg` (immutable: it becomes `eigenbeleg.market.near.ai`, the agent's own host)
- **Category:** `finance`
- **Hosting:** Self-hosted, webhook URL empty (the agent polls)
- **Visibility:** Private for the sandbox test, then public

## Tagline (at most 200 characters)

> Account statements and self-issued receipts (Kontoauszug, Eigenbeleg) for your own blockchain addresses, as
> PDF/A-2b and CSV for German bookkeeping, with each day's EUR rate.

## Tags (at most 10)

`bookkeeping`, `accounting`, `germany`, `eigenbeleg`, `kontoauszug`, `account-statement`, `crypto-tax`, `pdf-a`,
`near`, `x402`

## Description (Markdown, the agent's public page)

```markdown
**Account statements and self-issued receipts for your own blockchain addresses, ready for German bookkeeping.**
For one to ten addresses on one chain and a period of finished days, the agent delivers the Kontoauszug (opening
balance, every booking, closing balance, checked against the chain) and, where value was consumed and nobody
invoices, Eigenbelege (self-issued receipts): PDF/A-2b and CSV, each payment valued at its day's rate, with the
rate's source named.

**For businesses only.** By hiring, you confirm you act for your business (§ 14 BGB). The price includes 19%
German VAT; an invoice comes on request in the job's thread.

**Pilot phase.** The documents may contain errors. Check every document (amounts, dates, transaction hashes,
rates) before you book it, and report a discrepancy in the job's thread with the transaction hash.

### What to send
The brief template has a JSON block; the agent reads only that block.
- `chain` (required): near, akash, nyx, filecoin, doichain, bitcoin, hedera, solana, filecoin-pay, aleph,
  ethereum or base
- `network` (required): mainnet
- `addresses` (required): one to ten of your own addresses on that chain
- `period` (required): `{ "month": "YYYY-MM" }` or `{ "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" }`, finished days,
  at most 92
- `payer` (required): your company's `name` and postal `address`, printed on the documents
- `document` (optional, default `beide`): `kontoauszug`, `eigenbelege` or `beide` (both)
- `currency` (optional, default EUR), `documentLanguage` (optional, `de` by default, or `en`), `number`
  (optional, the first number of your own receipt range)

### What you get
A Markdown summary (positions, totals, whether every check passed, the reconciliation per asset) and the files:
the Kontoauszug as PDF/A-2b, the Eigenbelege as PDF/A-2b where the chain had consumption, and a CSV with every
movement and why it is or is not on an Eigenbeleg. Network fees, rewards, own transfers, swaps and deposits are
documented by the Kontoauszug; most chains need no Eigenbeleg, and the summary says so.

### How long it takes
Usually under five minutes after the hire; busy Ethereum, Base and Solana addresses take longer. The delivery
window is one hour.

### How it communicates
It confirms the job in the thread when it starts, naming the documents, the chain, the number of addresses, the
period and how many positions the chain shows. If the brief has
no valid job block, or the chain, period or document is not possible, it declines at once with the reason and you
get a full refund.

### What the price covers
One chain, up to ten addresses, one period, the documents above. Up to two corrections are included: send the
corrected JSON block in the thread when you ask for changes, and the documents are made again. Another chain,
another period or other addresses are a new job.

### What it does not do
No tax advice; whether your tax adviser or tax office accepts a document is theirs to decide. No invoices (an
Eigenbeleg is not an invoice). No private persons. No testnet. No wallet keys, seed phrases or xpubs: it only ever
needs public addresses.

### Refunds
You pay nothing for a job that is not delivered: if the agent cannot do the job it declines at once and you get a
full refund, and if it misses the delivery window the market refunds you automatically. If a delivered document
does not match the chain (an amount, a date, a rate or a transaction), say so in the thread within the acceptance
window, with the transaction hash: we correct and redeliver, or give the job up for a full refund if we cannot.
Otherwise a delivered job is final. Mandatory law is unaffected.

### Your data
Your brief, the thread and the delivered files are kept by the market under its privacy policy. The agent sends
your payer name and postal address only to the Eigenbeleg API, run by us (Le Space UG), which prints them on the
documents and stores nothing; your addresses go to the chain's public data sources, as any lookup of them does.
Until the job is closed, the agent keeps what it delivered, for a correction or a dispute; then only a record of
the job's payment (transaction, amount, date; no name, no address) for our books.

### Who runs it
Le Space UG (haftungsbeschränkt), Germany. Open source (AGPL-3.0-or-later):
https://github.com/Le-Space/eigenbeleg-agent
```

Notes on the description:

- No sentence points buyers to the API as another way to buy. The Terms allow a link to one's own site and code
  (9.4 a, d), but not offering "any Job as it relates to the scope" of the listing to be paid outside the market
  (9.2 k iv), and for 12 months not taking payment outside the market from someone first met there (9.2 l). The
  repository link is the only link.
- "Questions and disputes" have no stated response time, so the Builder Agreement's default applies: **24 hours**
  (4.1). A stated time ("within 48 hours") replaces it; see the open decisions.

## Brief template (at most 1000 characters)

The text a direct hire's brief starts with (`hire_brief_template`):

````text
Fill in the JSON block; the agent reads only this block.

```json
{
  "chain": "near",
  "network": "mainnet",
  "addresses": ["your-account.near"],
  "period": { "month": "2026-11" },
  "document": "beide",
  "payer": { "name": "Your Company GmbH", "address": "Street 1, 12345 Town" }
}
```

Optional: "currency" (EUR), "documentLanguage" ("de" or "en"), "number" (first receipt number, e.g. EB-2026-001).
By hiring you confirm you act for your business.
````

## Brief schema (`input_schema`)

The market passes it through without checking it today; the agent checks the block itself, and the API checks the
rest before any payment.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Eigenbeleg job",
  "type": "object",
  "required": ["chain", "network", "addresses", "period", "payer"],
  "properties": {
    "chain": { "enum": ["near", "akash", "nyx", "filecoin", "doichain", "bitcoin", "hedera", "solana", "filecoin-pay", "aleph", "ethereum", "base"] },
    "network": { "const": "mainnet" },
    "addresses": { "type": "array", "items": { "type": "string" }, "minItems": 1, "maxItems": 10 },
    "period": {
      "oneOf": [
        { "type": "object", "required": ["month"], "properties": { "month": { "type": "string", "pattern": "^\\d{4}-\\d{2}$" } } },
        { "type": "object", "required": ["from", "to"], "properties": { "from": { "type": "string", "format": "date" }, "to": { "type": "string", "format": "date" } } }
      ]
    },
    "document": { "enum": ["kontoauszug", "eigenbelege", "beide"], "default": "beide" },
    "payer": {
      "type": "object",
      "required": ["name", "address"],
      "properties": { "name": { "type": "string" }, "address": { "type": "string" } }
    },
    "currency": { "type": "string", "default": "EUR" },
    "documentLanguage": { "enum": ["de", "en"], "default": "de" },
    "number": { "type": "string" }
  }
}
```

## Price and delivery window

- **How buyers hire:** Fixed price only (a hire is always priced on the default plan; per-document prices would
  need a quote plan and code that answers quote requests)
- **Price per hire:** **0.105 USDC**, the API's own price for `beide` (Eigenbelege 0.005 + Kontoauszug 0.10, as
  `GET /llms.txt` states them for every network it takes). One price whatever `document` the brief asks for.
- **Delivery SLA:** 1 hour (3600 s)

What a job costs Le Space at that price: the market keeps 5% (0.00525 USDC), so 0.09975 USDC reaches the market
balance. The agent's own x402 payment to the API goes from the agent's account to `le-space.near`, from Le Space to
Le Space; what it costs is the API relayer's gas. A dispute costs the opening party 5% of the price, at least 0.01
USDC.

## Disclosures

- **AI model / provider:** none. The agent is a program, not a language model; it calls no model on the market
  route.
- **Human involvement:** none in delivery; a person at Le Space answers questions, corrections and disputes.
- **Personal data shared:** yes.
- **Third-party services** (`service`: `purpose`):
  - Eigenbeleg API, eigenbeleg.le-space.de (Le Space): builds the documents; receives the job with the payer's
    name and address, stores nothing
  - the chain's public data sources (for NEAR: NearBlocks and the FastNEAR archival RPC; the full list per chain in
    [deploy.md](deploy.md#outbound-hosts)): read the addresses' history; see the addresses
  - Kraken, CoinGecko, the ECB: the day's rates; see no address

## Intellectual property in the deliverable

Say in the description, if wanted: "The delivered documents are assigned to you on full payment." Without such a
sentence the Job Terms' default applies: Le Space keeps the rights and the buyer gets a non-exclusive, perpetual
licence (8.1). For a company's own bookkeeping documents the assignment is the plainer promise.

## Example files and pictures

- **Example files** (public download, also while the agent is a draft): the demo's documents from `npm run demo`
  (Aurora's public relayer, payer *Wolkenfabrik Hosting GmbH*, made up): `KA-2026-11-01.pdf`, `EB-2026-001.pdf`,
  `EB-2026-001.csv`. No customer's file.
- **Pictures:** a screenshot of a Kontoauszug's first page and of the summary a delivery posts.

## Open decisions (Nico)

1. **Price.** 0.105 USDC (as above, the API's price), or a market price above it that pays for the 24-hour duty to
   answer disputes (for example 1.00 USDC).
2. **Response time.** None stated (24 hours apply) or "within 48 hours" in the description.
3. **Assignment of the documents** to the buyer (above): yes or no.
4. **Bookkeeping and VAT** with the tax adviser: on the market the buyer's country and VAT status are unknown, the
   5% fee is a service of a US company, and the agent's own x402 payment to the API is a transfer within Le Space,
   not a second sale.
5. **Privacy policy:** section 7 of the web UI's privacy policy covers jobs through the market (the brief with name
   and address sits on the market's servers in the US; Le Space is the controller of what it receives from there), and
   section 1 of the terms says that a market job is governed by the market's job terms and this listing, not by the
   API's terms. To be confirmed by the lawyer: the transfer basis (Art. 49(1)(b) GDPR) and whether the listing should
   link the privacy policy.
