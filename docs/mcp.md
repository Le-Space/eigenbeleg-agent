# The API as an MCP server

Back to [api.md](api.md); how directories count it: [registries.md](registries.md).

An agent that works through tools (Claude, an IDE, an agent framework) adds one address and has the API as tools:
`POST <base>/mcp`, the [Model Context Protocol](https://modelcontextprotocol.io) over Streamable HTTP. An instance
serves it where `MCP_ENABLED=1` ([deploy.md](deploy.md)); elsewhere `/mcp` answers 404 and nothing names it.

## What it is

One more route of the same server ([`mcp.js`](../apps/api/src/mcp.js)). It is stateless: no session id, no
stream, every `POST` answered in its own JSON response; `GET` and `DELETE` answer 405. It speaks the revisions
`2025-06-18`, `2025-03-26` and `2024-11-05`. No authentication: the free tools are free on HTTP as well, and the
paid one is paid for per call.

Every tool is one of the API's own routes, asked over HTTP on the server's own socket for the caller: the same
checks, the same limits per IP, the same paywall, settlement and invoice, the same texts. A tool can do nothing
the route beside it cannot.

| Tool | The route it is | Paid | What it does |
| --- | --- | --- | --- |
| `preview` | `POST /eigenbeleg/preview` | no | positions, counts and totals; no files. The first call. |
| `challenge` | `POST /eigenbeleg/challenge` | no | per address the message to sign for `control`, the optional proof of control |
| `chains` | `GET /blocks` | no | the chains, networks, kinds and currencies this instance knows |
| `offer` | `GET /eigenbeleg` | no | the price and the networks it can be paid on (the 402's offer, as data) |
| `buy` | `POST /eigenbeleg` | yes | the documents: Kontoauszug, Eigenbelege or both |

The tools' input is the request's own JSON Schema ([`describe.js`](../apps/api/src/describe.js)): `buy` takes the
body of `POST /eigenbeleg` without `format`, `preview` the same without the payer. Resources: `eigenbeleg://llms.txt`
and `eigenbeleg://openapi.json`. One prompt, `statement-for-a-month`: preview, price and notice to the person, and
only after their yes the purchase. The server's `instructions` and the description of `buy` carry the test phase's
notice and that the paid API sells to businesses only.

Subscriptions, the invoice route and the test route are HTTP only.

## Paying through `buy`

x402's MCP transport, as `@x402/mcp` (2.35.0) speaks it:

1. `buy` without a payment answers with a tool error (`isError: true`) whose `structuredContent`, and whose first
   text, is the route's `PaymentRequired`: the same offer the 402 carries in `PAYMENT-REQUIRED`.
2. The client signs one of its `accepts` and calls `buy` again with the same arguments and the `PaymentPayload` in
   the call's `_meta["x402/payment"]`.
3. The result carries the summary, the files, and the settlement in `_meta["x402/payment-response"]`.

Behind it is the route, unchanged: a request that cannot be served is refused before a price is named, the work is
done before the payment is settled, a failed read charges nothing, the networks, tokens and relayers are the
route's, and where the instance issues invoices the payment gets its invoice. The offer's `resource` is the
route, `<base>/eigenbeleg`: that is what the payment is settled for.

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createx402MCPClient } from '@x402/mcp';

const client = createx402MCPClient({ name: 'my-agent', version: '1.0.0', schemes: [/* an x402 client scheme per network */], autoPayment: true });
await client.connect(new StreamableHTTPClientTransport(new URL('https://eigenbeleg.le-space.de/mcp')));
const result = await client.callTool('buy', { chain: 'near', addresses: ['…'], period: { month: '2026-11' }, payer: { name: '…', address: '…' }, document: 'kontoauszug' });
```

A client without x402 for MCP reads the offer from `offer` or from the tool error and can buy the same request
over HTTP ([x402.md](x402.md)).

## What `buy` answers

- First a text, and the same as `structuredContent`: the summary of the JSON answer (numbers, positions, totals,
  checks, the notice), `files` (the names), and `invoice` where one was issued (number, amounts, `url` and `key`
  to fetch it again).
- Then every file as an embedded resource, `eigenbeleg://documents/<name>`: each Kontoauszug and the Eigenbelege
  as `application/pdf` (base64), the CSV as text, the invoice as one more PDF.

Nothing is kept for it: the files are in the answer, as on HTTP with `format: "json"`. A `format` sent with the
call changes nothing.

## What a request through a tool is, to the server

The tool's own request to the route carries a secret of the running process and the caller's IP; with it, the
request counts for the caller (the preview's limit per IP holds across the route and the tool) and its links and
the offer's `resource` name the host and scheme the caller used. Without the secret the two headers mean nothing.
The log holds the path of both requests, `POST /mcp` and the route, and nothing of their bodies.

## Directories

Where the endpoint is on, the registration file names it as a service, `{ "name": "MCP", "endpoint": "<base>/mcp",
"version": "2025-06-18" }`, and `GET /` and `/llms.txt` name it too. A registry reads the file again when it is
asked to or when the entry's `agentURI` is set again; that is the owner's act ([registries.md](registries.md)).
