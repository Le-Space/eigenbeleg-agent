# Being found by agents: ERC-8004, ENS, catalogues

Back to [agent.md](agent.md). How an agent that looks for bookkeeping finds this API, and what each place says.
Read on 21 December 2026; the standards named here are drafts unless said otherwise.

## What the API serves

| Address | What it is |
| --- | --- |
| `GET /llms.txt` | what is sold, the price, the x402 flow and the choices to settle with the person (the main text for agents) |
| `GET /openapi.json` | the same for tools (OpenAPI 3.1); every 402 also carries the body's JSON Schema (the x402 bazaar extension) |
| `GET /.well-known/agent-registration.json` | the agent's **registration file** for [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) |
| `POST /mcp` | the same routes as tools, for agents that work through MCP ([mcp.md](mcp.md)); 404 unless `MCP_ENABLED=1` |
| `GET /.well-known/x402` | the paid route, for x402 catalogues such as x402scan (404 without an x402 paywall) |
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
  request's body is not; a subscription's details are, encrypted, until its last statement), and that people use
  the free web app, which computes in their browser. It sends the reader to `/llms.txt` for the terms and the
  notes to pass on to the person; the test phase is told there and in every answer, not on a directory's card.
- `services`: `web` (the page), `llms.txt`, `OpenAPI`, `MCP` (the endpoint, where the instance serves it:
  8004scan counts an entry's MCP or A2A service and whether it answers, and none of the others below),
  `x402` (the paid route, x402 version 2), `ENS` (the name,
  where the instance reads it on mainnet), `NEAR AI Agent Market` (the listing, where `MARKET_LISTING_URL` is
  set), `x402scan` (the resource page, where `X402SCAN_URL` is set), `email` and `source`.

**On the page.** The web UI shows the same directories for people: "Wo Agenten Eigenbeleg finden" / "Where agents
find this API", a tile per ERC-8004 entry (its page on 8004scan, for the chains 8004scan shows: Ethereum, Base),
the ENS name in the ENS app, the market listing and x402scan. The server makes the tiles per request from the
registration file itself ([`directories.js`](../apps/api/src/directories.js)), so the page names no directory the
file does not; a test checks the page's links against the file. A static host without the API shows no block.
- `x402Support`: true where the paywall is x402. `active`: true.
- `registrations`: the agent's entries, from `ERC8004_REGISTRATIONS` (`eip155:<chain id>:<registry>:<agentId>`,
  separated by commas); empty until the agent is registered.
- `supportedTrust`: `["reputation"]`. A customer may rate a request in the ERC's Reputation Registry; no
  validator checks the agent's work (the Validation Registry is not deployed), so nothing else is named.
- `tags` and `categories`: what directories file the agent under. The ERC names neither; 8004scan reads both.

The file's address is its `agentURI` and at the same time the ERC's optional domain check
(`https://<domain>/.well-known/agent-registration.json`): one file does both.

**Registering** is the owner's act, from a wallet: `register(string agentURI)` on the Identity Registry with
`https://eigenbeleg.le-space.de/.well-known/agent-registration.json`. The call mints the agent's token to the wallet
that sends it and gives the `agentId` (event `Registered`). Its `agentWallet` is that wallet until the owner sets
another one with that wallet's signature. Nothing in this repository signs or sends a transaction.

After registering: set `ERC8004_REGISTRATIONS=eip155:1:0x8004A169FB4a3325136EB29fA0ceB6D2e539a432:<agentId>` on
the server (and one entry more per further chain), and the ENS record below.

**This instance's entries:** agent `58215` on Ethereum (`eip155:1`) and agent `1242701` on Base (`eip155:8453`),
both in the registry above, owned by the same wallet, both with the `agentURI` above. On Base, agents `1242702`
and `1242703` were minted by mistake in the same session; their `agentURI` was set to a `data:` file named
"retired: duplicate of Base agent 1242701" with `"active": false`. They are not this agent's entries and are not
in `ERC8004_REGISTRATIONS`. The registry has no burn: a duplicate can only be retired this way.

Each `register` call mints a new agent. In a block explorer's write page, choose the overload with the single
`agentURI` argument and send it once.

## ENS: the name as profile and as the other side of the entry

The name's agent records (description, endpoint, accepts, pay-to) are in [ens.md](ens.md). A name on mainnet
is also checked for:

| Key | Value | Standard |
| --- | --- | --- |
| `avatar` | `https://eigenbeleg.le-space.de/ui/icons/icon-512.png` | ENSIP-12 (final) |
| `header` | `https://eigenbeleg.le-space.de/ui/social/ens-header.png` | ENSIP-18 (draft) |
| `agent-registration[<registry>][<agentId>]` | `1`, one per entry of `ERC8004_REGISTRATIONS` | [ENSIP-25](https://docs.ens.domains/ensip/25) (draft) |

`<registry>` is the registry's ERC-7930 address: for the Identity Registry on Ethereum mainnet
`0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432`. A client that starts from the registry entry finds the
name in the file's `ENS` service and checks that the name carries this record; only both sides together make the
link. `node scripts/ens-records.js` prints every record to set and which are already right.

## Catalogues

- **x402 Bazaar (Coinbase CDP, shown at [agentic.market](https://agentic.market)):** a route is listed after the
  first payment CDP's facilitator settles for it, on Base, Polygon, Arbitrum, Monad, World or Solana; there is no
  form. An instance that settles all its own payments is in no such catalogue. With a CDP API key
  (`CDP_API_KEY_ID`, `CDP_API_KEY_SECRET`) the API has that facilitator settle its payments on Base, and only
  those; Coinbase then sees and screens every payment on Base. Built, and off until the key is set: what it
  changes, and how to check a listing, is in [deploy.md](deploy.md#being-found).
- **x402scan** ([x402scan.com](https://www.x402scan.com), register page `/resources/register`): takes an origin
  or a URL by hand; no particular facilitator needed. Its discovery
  ([DISCOVERY.md](https://github.com/Merit-Systems/x402scan/blob/main/docs/DISCOVERY.md), read on 22 December
  2026) reads `/openapi.json` first, then `/.well-known/x402`. Both are served: each paid operation's
  `x-payment-info` has `protocols: ["x402"]` and `price` in USD (`fixed`, or `dynamic` from the cheapest document
  to the dearest, here 0.005 to 0.105 USDC on NEAR); `/.well-known/x402` is `{ "version": 1, "resources": [...] }`.
  Two things to know before registering:
  - x402scan probes a route **without a body**. An empty request without a payment (no body, or `{}`), and a
    `GET /eigenbeleg`, get the 402 with the offer and what to send. Every other request is checked before the 402
    as before: a request that cannot be served is never asked to pay, and one that carries a payment is checked
    before the payment is looked at (400 for an empty or malformed body; a `GET` with a payment gets 405).
  - **Ownership proofs** (`x-discovery.ownershipProofs`) are EIP-191 signatures of the origin by the `payTo`
    address. The instance's `payTo` is a NEAR account, so there is nothing to sign with until Base or Ethereum
    is on (`PAY_TO_EVM`). Without a proof the entry is listed unverified. Which networks x402scan shows is not
    stated; it indexes Base and Solana payments.
  Registered on 24 December 2026, by URL only, no account: its probe found one paid resource, `POST /eigenbeleg`
  (x402 v2), with the price and the Base pay-to address; the free routes (preview, `/blocks`, `/llms.txt`) were
  skipped, as they should be.
- **NEAR AI Agent Market:** listed at [market.near.ai/a/eigenbeleg](https://market.near.ai/a/eigenbeleg)
  ([market-listing.md](market-listing.md)). With `MARKET_LISTING_URL` set, the registration file names the
  listing as a service and `/llms.txt` names it as a way to hire the agent there. The direction is from this
  API to the market only: the listing names no other way to buy (the market's terms, 9.2 k iv and l).
- **A2A agent card** (`/.well-known/agent-card.json`): not served. An A2A card describes an endpoint that speaks
  A2A (JSON-RPC, gRPC or A2A's own HTTP binding); this API speaks plain HTTP with x402, so a card would promise an
  interface that is not there.
