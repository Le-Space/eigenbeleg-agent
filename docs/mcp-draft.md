# An MCP endpoint for the API (draft)

Back to [registries.md](registries.md). A design to decide on, not a description of what is built: nothing here
is served yet. Read against 8004scan's public API on 27 December 2026.

## Why

The API speaks plain HTTP with x402. An agent that works through tools (Claude, an IDE, an agent framework) has to
be told how to call it; with an MCP server it adds one URL and has the tools.

It is also what agent directories look for. 8004scan sorts an entry by whether it declares an MCP or A2A service
that answers: without one an entry is "no-core-service" and its score stays between 12 and 25; with one that is
healthy it is between 30 and 55 before any feedback, and higher bands open with feedback from real customers. Of
this instance's services it counts `web`, `email` and `ENS`; `OpenAPI`, `x402` and `llms.txt` are not counted.

The rule from [registries.md](registries.md#catalogues) holds here as for the A2A card: a service is named only
where the interface is really there. So the endpoint comes first, the entry in the registration file second.

## What it is

One more route of the API, `POST /mcp`: MCP over Streamable HTTP, stateless (no session id, no server-sent
stream, every call answered in its own response). `GET /mcp` answers 405. No second process, no second port, no
state of its own; each tool calls the same code as the HTTP route beside it, so a tool can do nothing the HTTP API
cannot, and the limits, checks and texts are the same.

- Server name `eigenbeleg`, version the build's version, protocol `2025-06-18`.
- `instructions`: the opening of `/llms.txt` (what is sold, businesses only, the test phase's notice and that it
  is to be passed on with every delivery).
- Rate limits per IP as on the HTTP routes; the body limits too.
- No authentication: the free tools are free on HTTP as well, and the paid tool is paid for per call.

### Tools

| Tool | HTTP route it is | Paid | What it does |
| --- | --- | --- | --- |
| `preview` | `POST /eigenbeleg/preview` | no | counts and totals for a chain, addresses and period; no files. The first call. |
| `challenge` | `POST /eigenbeleg/challenge` | no | per address the challenge for `control`, the optional proof of control |
| `chains` | `GET /` (the chains and their blocks) | no | which chains and networks are served, and what each needs |
| `offer` | `GET /eigenbeleg` | no | the price of a request and the networks it can be paid on (the 402's `accepts`) |
| `buy` | `POST /eigenbeleg` | yes | the documents: Kontoauszug, Eigenbelege or both, as files |

Each tool's `inputSchema` is the JSON Schema the 402 already carries for the body ([describe.js](../apps/api/src/describe.js)),
so there is one schema, not two. Every tool has a title, a description and annotations (`readOnlyHint` for the four
free ones). Every result carries the notice of the test phase, as every HTTP answer does.

Subscriptions (`/eigenbeleg/subscribe`), the invoice route and the test route stay HTTP only in the first version:
a subscription takes an e-mail address and runs for a year, which wants more care than a tool call gives it.

### Resources and prompts

- Resources: `eigenbeleg://llms.txt` (the text for agents) and `eigenbeleg://terms` (the terms of business, the
  binding German text with the English one for reading).
- One prompt, `statement-for-a-month`: asks for chain, addresses, month and the payer, runs `preview`, shows the
  person the price and the notice, and only then `buy`.

### Paying through a tool

x402 defines an MCP transport: a paid tool called without a payment answers with a tool error whose structured
content is the same payment requirement a 402 carries; the client signs it and calls the tool again with the
payment in the call's `_meta` (`x402/payment`); the result carries the settlement in `_meta`
(`x402/payment-response`). **To check against the x402 specification's MCP transport at the commit we build
against before writing code**; the key names above are from memory of that document.

Behind it nothing changes: the same order as on HTTP (the request is checked and priced first, a request that
cannot be served is never asked to pay, the work is done before the payment is settled, a failed read charges
nothing), the same networks and tokens, the same relayers, the same replay protection, the same invoice where the
instance issues one.

A client without x402 for MCP is not stuck: `offer` names the HTTP route and `/llms.txt`, and the same request
can be bought there.

The files come back as embedded resources (PDF/A and CSV, base64) with a text summary; the invoice, where one is
issued, as one more resource with its number and its address for fetching it again.

## What it is not

- Not a wallet: the server never holds a customer's key and signs nothing for them.
- Not a way round the terms: `buy` is for businesses (§ 14 BGB), said in the tool's description and in
  `instructions`, as on HTTP.
- Not an A2A endpoint. An A2A card stays unserved for the reason in [registries.md](registries.md#catalogues).

## What changes outside the route

- The registration file gets `{ "name": "MCP", "endpoint": "<base>/mcp", "version": "2025-06-18" }`, only on an
  instance that serves the route; `/llms.txt`, `GET /`, `/openapi.json` and the page's block for agents name it.
- The ENS name can carry `agent-endpoint[mcp]` beside `agent-endpoint[x402]` (set by the owner, from a wallet).
- The privacy policy and the terms: nothing new is stored and nothing new is sold, but both name the routes, so
  both are read against the change.
- Registries read the file again only when asked or when the entry's `agentURI` is set again; that is the
  owner's act.

## Build

The official TypeScript SDK (`@modelcontextprotocol/sdk`) has a stateless Streamable HTTP transport that mounts on
Express. It is one dependency more in an API that keeps few; the alternative is the handful of JSON-RPC methods
by hand (`initialize`, `tools/list`, `tools/call`, `resources/list`, `resources/read`, `prompts/list`,
`prompts/get`, `ping`). Proposed: the SDK, pinned to an exact version, behind one module `apps/api/src/mcp.js`
that gets the route handlers passed in, so the tools cannot drift from the routes.

Steps, each its own pull request:

1. The route with the four free tools, the resources and the prompt; tests with the SDK's client against the
   running app; `MCP_ENABLED` off by default.
2. `buy` with the x402 MCP transport; tests with a test paywall as for the HTTP route; a run on the test route's
   network before mainnet.
3. The registration file, `/llms.txt`, the page and the docs name the endpoint where it is on; the changelog.
4. On the host: switch it on (the operator's word); then the registry reads the file again (the owner's act).

## Open questions

1. `buy` in the first release, or the free tools first and `buy` after a week of watching them? The directory's
   check passes with the free tools alone; the product is only whole with `buy`.
2. The SDK as a dependency, or the methods by hand?
3. Files as embedded resources (large for a busy address), or a link that lives for a short time? A link would
   mean keeping documents, which the API does not do today; embedded keeps the promise "nothing is stored".
4. Should `buy` ask for the person's confirmation through MCP elicitation where the client supports it, or is the
   signature on the payment confirmation enough?
5. Does a claim of "MCP" in the registration file need the paid tool to be there, to be an honest description of
   a paid API? Proposed: yes, name it in directories only from step 2 on.
