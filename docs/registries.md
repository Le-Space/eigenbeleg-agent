# Being found by agents: ERC-8004, ENS, catalogues

Back to [agent.md](agent.md). How an agent that looks for bookkeeping finds this API, and what each place says.
Read on 21 December 2026; the standards named here are drafts unless said otherwise.

## What the API serves

| Address | What it is |
| --- | --- |
| `GET /llms.txt` | what is sold, the price, the x402 flow and the choices to settle with the person (the main text for agents) |
| `GET /openapi.json` | the same for tools (OpenAPI 3.1); every 402 also carries the body's JSON Schema (the x402 bazaar extension) |
| `GET /.well-known/agent-registration.json` | the agent's **registration file** for [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) |
| `GET /ens.json` | what the agent's ENS name states, read live, beside what this instance expects ([ens.md](ens.md)) |

All of it is made from the instance's own settings: the networks named are the ones its paywall takes, so a
network that is prepared but not switched on is named nowhere.

## ERC-8004: the registration file

ERC-8004 ("Trustless Agents", a draft) keeps agents in an **Identity Registry**, an ERC-721 contract: each agent is a
token, its owner a wallet, and its `agentURI` the address of a JSON file that describes it. The registry has the
same address on Ethereum mainnet, Base and the other mainnets, `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`.
Explorers such as 8004scan and the agent0 SDK read the registry's events and the files they point to.

[`agent-registration.js`](../apps/api/src/agent-registration.js) makes the file:

- `type`, `name`, `description`, `image` (the page's icon): what an ERC-721 app shows. The description names the
  documents, that the API is for agents acting for a business, the networks USDC is taken on, what is kept (a
  request's body is not; a subscription's details are, encrypted, until its last statement), the pilot phase, and
  that people use the free web app, which computes in their browser.
- `services`: `web` (the page), `llms.txt`, `OpenAPI`, `x402` (the paid route, x402 version 2), `ENS` (the name,
  where the instance reads it on mainnet), `email` and `source`.
- `x402Support`: true where the paywall is x402. `active`: true.
- `registrations`: the agent's entries, from `ERC8004_REGISTRATIONS` (`eip155:<chain id>:<registry>:<agentId>`,
  separated by commas); empty until the agent is registered.
- No `supportedTrust`: the ERC reads a file without it as one for discovery only. The Reputation Registry takes
  feedback from anyone either way; the Validation Registry is not deployed.

The file's address is its `agentURI` and at the same time the ERC's optional domain check
(`https://<domain>/.well-known/agent-registration.json`): one file does both.

**Registering** is the owner's act, from a wallet: `register(string agentURI)` on the Identity Registry with
`https://eigenbeleg.le-space.de/.well-known/agent-registration.json`. The call mints the agent's token to the wallet
that sends it and gives the `agentId` (event `Registered`). Its `agentWallet` is that wallet until the owner sets
another one with that wallet's signature. Nothing in this repository signs or sends a transaction.

After registering: set `ERC8004_REGISTRATIONS=eip155:1:0x8004A169FB4a3325136EB29fA0ceB6D2e539a432:<agentId>` on
the server (and one entry more per further chain), and the ENS record below.

## ENS: the name as profile and as the other side of the entry

The name's agent records (description, endpoint, accepts, pay-to) are in [ens.md](ens.md). A name on mainnet
is also checked for:

| Key | Value | Standard |
| --- | --- | --- |
| `avatar` | `https://eigenbeleg.le-space.de/ui/icons/icon-512.png` | ENSIP-12 (final) |
| `header` | `https://eigenbeleg.le-space.de/ui/social/eigenbeleg-en.png` | ENSIP-18 (draft) |
| `agent-registration[<registry>][<agentId>]` | `1`, one per entry of `ERC8004_REGISTRATIONS` | [ENSIP-25](https://docs.ens.domains/ensip/25) (draft) |

`<registry>` is the registry's ERC-7930 address: for the Identity Registry on Ethereum mainnet
`0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432`. A client that starts from the registry entry finds the
name in the file's `ENS` service and checks that the name carries this record; only both sides together make the
link. `node scripts/ens-records.js` prints every record to set and which are already right.

## Catalogues

- **x402 Bazaar (Coinbase CDP):** a route is listed when CDP's facilitator settles a payment for it, on Base or
  Solana. This API settles its own payments (on NEAR and Hedera), so it is in no such catalogue. Being listed means
  settling through that facilitator, which then sees every payment. Not done.
- **x402scan:** takes a URL that answers with a valid 402 by hand; no particular facilitator needed. Not done yet.
- **NEAR AI Agent Market:** [market-listing.md](market-listing.md).
- **A2A agent card** (`/.well-known/agent-card.json`): not served. An A2A card describes an endpoint that speaks
  A2A (JSON-RPC, gRPC or A2A's own HTTP binding); this API speaks plain HTTP with x402, so a card would promise an
  interface that is not there.
