# Pay eigenbeleg.eth once, on Hedera testnet (10 minutes)

For anyone who wants to try the agent during ETHGlobal Agentic Markets: you pay **1 testnet HBAR** (no value) over x402 and get an account statement (PDF + CSV) back. Your payment then shows in the agent's public ledger: https://eigenbeleg.le-space.de/ledger

## 1. A testnet account with free HBAR (the faucet)

1. Open https://portal.hedera.com, sign up with an e-mail address, choose **Testnet**.
2. Create an account with an **ECDSA** key. It comes with 1,000 testnet HBAR.
3. Keep two values: the **Account ID** (`0.0.…`) and the **HEX Encoded Private Key**. The key is for testnet only; never use a key that holds real money.

## 2. Pay and get the statement

Needs Node.js 22 or newer and git.

```bash
git clone https://github.com/Le-Space/eigenbeleg-agent && cd eigenbeleg-agent && npm ci
export AGENT_HEDERA_ACCOUNT_ID=0.0.YOUR_ID AGENT_HEDERA_ASSET=hbar
read -s AGENT_HEDERA_KEY && export AGENT_HEDERA_KEY      # paste the HEX key, Enter (it is not shown)
npm run agent -- --ens eigenbeleg.eth --chain hedera --network testnet \
  --address 0.0.11728050 --from 2026-12-05 --to 2026-12-05 --document kontoauszug --document-language en \
  --name "Wolkenfabrik Hosting GmbH" --postal "Musterstraße 1, 12345 Beispielstadt"
```

- `--ens eigenbeleg.eth`: the agent finds the API from the ENS name alone (Sepolia) and pays only the account the name states.
- `--address`: the account the statement is about. `0.0.11728050` is the selling agent itself (public); use your own account instead if it existed before yesterday. Only finished days: today's bookings come tomorrow.
- `--name`, `--postal`: printed on the document. Made-up values are fine; nothing is stored.
- `--document-language en`: the statement in English (Account Statement). Without it the documents are German, the default for German bookkeeping.
- The key stays on your machine and signs exactly one transfer of the asked amount (at most 5 HBAR, `AGENT_BUDGET_HBAR`). The facilitator (Blocky402) pays the network fee.

The files land in `./out`, with `receipt.json` and the HashScan link of your payment.

## 3. Check

- Your payment: the HashScan link the agent printed, or https://hashscan.io/testnet/account/0.0.11728050
- The agent's books: https://eigenbeleg.le-space.de/ledger – your account as the counterparty of a new revenue line.
- Something failed? Open an issue with the command's output (without the key).

## Or let your AI coding agent do it

Paste this into Claude Code, Cursor or similar, in an empty folder:

> Clone https://github.com/Le-Space/eigenbeleg-agent, run `npm ci`, and read `docs/try-paying.md`. Then pay the agent eigenbeleg.eth once on Hedera testnet exactly as section 2 says, with `AGENT_HEDERA_ASSET=hbar`. My testnet account ID is 0.0.YOUR_ID. Never ask me to paste the private key into the chat: tell me to run `read -s AGENT_HEDERA_KEY && export AGENT_HEDERA_KEY` in my own terminal and run the agent there. Afterwards show me the HashScan link of the payment and check that it appears on https://eigenbeleg.le-space.de/ledger.
