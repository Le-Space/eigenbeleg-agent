# The agent's ENS name

Back to [hedera.md](hedera.md). Built during ETHGlobal Agentic Markets (December 2026); nothing of it existed before.

An agent that sells to other agents needs to be found, and the buyer needs to know whom it pays. Here the selling agent's **ENS name is its business card**: its text records say what it sells, where its x402 endpoint is, what it takes, and which account it is paid on. A buying agent starts from the name alone, and **pays only the account the name states**. A `402` that asks for another account is refused before anything is signed. The name is the root of trust, not the URL.

## The records

Text records of the name (ENSIP-5); the two `agent-…` keys follow [ENSIP-26](https://docs.ens.domains/ensip/26) (a draft), with `x402` as the protocol of the endpoint:

| Key | What it states | Example |
| --- | --- | --- |
| `description` | what the agent sells | Bookkeeping for agents: account statements and self-issued receipts … |
| `url` | its website | `https://eigenbeleg.le-space.de` |
| `agent-context` | what another agent should read first | Read …/llms.txt first. … |
| `agent-endpoint[x402]` | the base URL of its x402 API | `https://eigenbeleg.le-space.de/testnet` |
| `x402-accepts` | what it takes, best first: `<network>/<asset>`, separated by spaces | `hedera:testnet/HBAR hedera:testnet/USDC` |
| `x402-pay-to[<network>]` | the account it is paid on, one record per network of `x402-accepts` | `x402-pay-to[hedera:testnet]` = `0.0.…` |

The networks are named as x402 names them (CAIP-2). `x402-accepts` and `x402-pay-to[…]` are this project's own keys: ENS has no address record for a Hedera account that a wallet's ENS app would let its owner set, and a text record keeps the account in the form x402 uses.

Nothing is hard-coded: the values a seller should publish are made from its own settings ([`ens-card.js`](../apps/api/src/ens-card.js)), and the buyer reads them from ENS at each run.

**Which route a name states** depends on where it is registered. A name on **Ethereum mainnet** (`ENS_NETWORK=mainnet`) states the **main route**: endpoint `https://eigenbeleg.le-space.de`, USDC on each network of `PAY_NETWORKS`, on Filecoin USDFC (for example `near:mainnet/USDC hedera:mainnet/USDC eip155:314/USDFC`), and one `x402-pay-to[…]` per network (`PAY_TO`, `PAY_TO_EVM`, `HEDERA_PAY_TO`). A name on **Sepolia** states the **test route** (`/testnet`, testnet money). A buyer that starts from a mainnet name therefore never pays testnet money, and one that starts from a test name never pays real money. When the instance's name is on mainnet, `/hackathon` gives the test route's URL for its testnet steps instead of the name.

## How it is read

[`packages/ens`](../packages/ens/src/index.js) reads through viem's Universal Resolver (ENSv2-ready from viem 2.35, CCIP-Read included), with no resolver address configured, and treats any dot-separated name as a name, not only `.eth`. Resolution starts on Ethereum: `ENS_NETWORK=sepolia` (the default here, for a name registered on Sepolia) or `mainnet`. `ENS_RPC_URL` is the RPC to ask; without it viem's public default. Set it on a server: the public default rate-limits by IP address (HTTP 429), and a hosted instance that reads on every page view meets that limit sooner than a laptop does. A read asks once more after a failure and gives up after 12 seconds at the latest; `/ens.json` then answers 502 and `/hackathon` says that the name could not be read, and the failure is served for 15 seconds before the RPC is asked again.

## The seller

With `ENS_NAME` (and `PUBLIC_URL`) set, the API

- answers `GET /ens.json`: the name's records as ENS has them right now, each beside the value this instance expects from its own settings, and `matchesThisInstance`;
- names the name in `GET /` and `/llms.txt`;
- shows it, resolved live, on [`GET /hackathon`](../apps/api/src/hackathon-page.js);
- names a payer in its ledger by the payer's **verified ENS name** where it has one: a Hedera account made from an ECDSA key has that key's EVM address, and its primary ENS name counts only when the name resolves back to the same address. Otherwise the ledger shows the account number alone.

Setting the records is the owner's act, from a wallet. This prints what to set, and what is already right (it reads only):

```bash
node scripts/ens-records.js
```

## The buyer

```bash
npm run agent -- --ens eigenbeleg.eth --chain near --network testnet --address eigenbeleg-agent.testnet --month 2026-11 --document kontoauszug --name "Wolkenfabrik Hosting GmbH" --postal "Musterstraße 1, 12345 Beispielstadt"
```

No `--api`: the endpoint is the name's `agent-endpoint[x402]`. The agent prints what the name states, pays within its budget and only to `x402-pay-to[<network>]`, and writes the name into its receipt (`seller.ens`, `seller.paidOnlyTo`). If the name states no account for the network the 402 offers, or another one, the run stops with `not paying: the 402 asks for … ; the seller's name states …`.

## Profile and ERC-8004

A name on mainnet is also the agent's profile (`avatar`, `header`) and the ENS side of its ERC-8004 entries
(ENSIP-25): see [registries.md](registries.md). `/ens.json` and `scripts/ens-records.js` check those records too.

## Limits

- The PDFs do not name counterparties by ENS name: the documents are made by the published `@le-space/*` packages, which this event did not change. The names are in the agent's ledger (payers) and in the buyer's receipt (the seller).
- `x402-accepts` and `x402-pay-to[…]` are not a standard. ENSIP-26 is a draft.
- A payer whose Hedera account has no ECDSA key, or whose address has no primary name on the network ENS is read on, is shown by account number.
- Nothing here writes to ENS.
