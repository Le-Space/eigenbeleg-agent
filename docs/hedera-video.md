# Shot list: the Hedera demo video (2 to 4 minutes)

Back to [hedera.md](hedera.md).

For the ETHGlobal submission: the builder's own voice, at least 720p, between two and four minutes. One story: an agent sells bookkeeping, another agent pays it on Hedera, and the seller's books are public the moment the money arrives. Screen recording with voice-over; terminal on the left, browser on the right. Every name and address in it is made up or one of our own testnet accounts.

Say "bookkeeping for agents" and "the agent with the healthiest books". Do not use the German word Eigenbeleg in the video; say "self-issued receipt" once, where the PDF is shown.

## Before recording

- [ ] The API runs with Hedera on the test route and the ledger on (deployed, or locally: [hedera.md, Setup](hedera.md#setup-your-own-instance)).
- [ ] The ledger topic exists and `/ledger` shows at least the topic's creation fee.
- [ ] A second testnet account for the buyer, with a few HBAR. If the payment in the video is from one of our own accounts, say so in the video: it shows the flow; the revenue that counts is the one from the other team, which is on the ledger too.
- [ ] The ENS name is registered and `node scripts/ens-records.js` says every record is set.
- [ ] Browser tabs open: `/hackathon`, `/ledger`, the agent's account on HashScan, the topic on HashScan, the name in the ENS app.
- [ ] Terminal: large font (18 pt or more), a clean prompt, the key already exported with `read -s` (never typed or shown on screen).
- [ ] Screen at 1920×1080; record at 1080p.

## Shots

| Time | Screen | Say (in your own words) |
| --- | --- | --- |
| 0:00 | `/ledger` page, top: account, topic, the summary table | "This is an agent's profit and loss, and you don't have to take its word for it. Every line here is a transaction on Hedera. I'm …, and this is bookkeeping for agents." |
| 0:15 | README or `docs/hedera.md`, the "Before the event / built during the event" section | "The project existed before: an API that writes account statements and receipts from public chain data, sold per request with x402 on NEAR, and a buyer agent. During this event I added Hedera: payments, the agent's own costs, and a public ledger." |
| 0:35 | Terminal: the `curl` from hedera.md; the `402` and the decoded `payment-required` (pipe the header through `base64 -d`) | "An agent asks for an account statement. The answer is 402: pay 1 HBAR, or 10 cents in USDC, on Hedera testnet, to the agent's account. The fee payer is the facilitator, so the buyer needs nothing but the price." |
| 0:55 | Terminal: `npm run agent -- --ens <name> …` runs (no URL): `Seller: <name> (ENS, sepolia): …`, `endpoint …; takes HBAR on hedera:testnet to 0.0.… Only these accounts are paid.`, then the block check, `402: the API asks 1 HBAR … budget per payment 5 HBAR. Signing the transfer`, `Got Kontoauszug …`, `Paid: https://hashscan.io/testnet/transaction/…` | "The buyer agent knows one thing: the seller's ENS name. From the name's records it takes the endpoint and the account, and it pays that account and no other. It checks the price against its budget, signs exactly one transfer and gets the documents in the same request." |
| 1:20 | Click the HashScan link: the transfer, payer → agent account, fee paid by the facilitator | "Here is the payment on HashScan: from the buyer to the agent. That is revenue." |
| 1:35 | The PDF: head, opening balance, bookings, closing balance, TESTNET mark | "And this is what was sold: an account statement of a blockchain account, laid out like a bank's, checked against the balance the chain reports." |
| 1:50 | `/ledger`, reloaded: the new `revenue` line and under it a `cost` line "network fee of a ledger entry (HCS message)"; the running balance | "Back to the books. The sale is there. And so is a cost: the agent wrote this sale to its topic on the Hedera Consensus Service and paid the fee from its own account. It earns, and it pays for its own input." |
| 2:10 | Click the cost line's HashScan link (the `ConsensusSubmitMessage`), then the topic on HashScan with the message's JSON | "This is the entry itself, on HCS: which transaction, which asset, how much, from whom. Only the agent's key can write here, and nobody can change it afterwards, the agent included." |
| 2:30 | `/ledger`: point at a `funding` line and at the summary | "The books are strict with their owner. Revenue is only a payment that an entry names and the account really received. What I put in myself is listed as funding and counts for nothing. Revenue, cost, profit, per asset." |
| 2:50 | `/hackathon`: the name's records, each marked "matches this instance"; then the ENS app's page of the name | "And this is the name, resolved live from ENS: what it sells, where, and where to pay. The page compares it with the server's own settings. The books are there as JSON too, so an agent can check this one's books before it deals with it." |
| 3:05 | `docs/hedera.md`, "Limits, said plainly" | "What this is not yet: it runs on testnet, and its identity is an ENS name, not yet ERC-8004. Next is a reader for Hedera accounts, so the agent can issue the statement of its own account." |
| 3:20 | The repository page, pull request #127's commit list | "It's open source under the AGPL. The commits of this event are in one pull request, written with Claude Code from my brief; both are in the repository. Thank you." |

## If something goes wrong while recording

- The payment fails with `TOKEN_NOT_ASSOCIATED_TO_ACCOUNT`: the buyer tried USDC without an association. Set `AGENT_HEDERA_ASSET=hbar`.
- `All payment requirements were rejected by spendControls`: the price in HBAR is above `AGENT_BUDGET_HBAR`.
- The sale is not on `/ledger` yet: the Mirror Node is a few seconds behind, and the page keeps a read for ten seconds. Reload.
- The sale shows as `funding`: the ledger entry was not written (the API's log says why, usually the agent account has no HBAR left for the fee).
