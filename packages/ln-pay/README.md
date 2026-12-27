# @eigenbeleg/ln-pay

Receiving a payment over Bitcoin Lightning for x402 `exact` on `lnbtc`: for paying the Eigenbeleg API in Bitcoin. **Built, and switched off**: no instance offers it ([docs/x402.md](../../docs/x402.md#bitcoin-over-lightning-built-switched-off)).

It implements `specs/schemes/exact/scheme_exact_lnbtc.md` of [x402-foundation/x402](https://github.com/x402-foundation/x402) at commit `6fe0d4bfd104e8c61ae0b6aeaefe9da506d502ff`, with the `http:1` request binding only. The official `@x402/lnbtc` was an open pull request when this was written; once it is published it replaces this package.

| Function | What it does |
| --- | --- |
| `decodeInvoice(bolt11)` | A BOLT11 invoice, decoded strictly, its signature checked: currency, amount in millisatoshis, creation time, expiry, payment hash, description hash, and the key that signed it. |
| `httpBinding({ method, url, body, headers, bound })` | The request hash of `http:1`: SHA-256 over the JCS (RFC 8785) text of the method, the URL, a hash of the body bytes and a hash per bound header. It is the invoice's description hash. |
| `invoiceProblem({ invoice, network, amount, requestHash, payTo, maxTimeoutSeconds, now })` | What a server checks before an invoice goes into a 402; the reason it fails, or null. |
| `checkProof({ requirements, accepted, payload, now })` | The facilitator's validation of a paid proof, in the spec's order and with its reason codes; `SHA-256(preimage) == payment hash` is checked locally. |
| `phoenixdReceiver({ url, password })` | A receiver that only creates invoices: [phoenixd](https://github.com/ACINQ/phoenixd) over HTTP with its `limited-access` password. `createInvoice({ sats, descriptionHash, expirySeconds })` and `nodeId()`. |

What holds:

- **No key, no spending.** Nothing here signs or pays. The receiver's credential reaches no endpoint that spends; the node, its seed and its channels are on another machine.
- **No node is asked to check a payment.** The invoice's signature names the node, the preimage proves the payment.
- **No secret in an error.** The receiver's errors name the step and the HTTP status, never the password or the node's answer. A preimage is a bearer proof: callers must not log it.

`@eigenbeleg/ln-pay/testing` is a Lightning node in memory, for tests only: it signs invoices with a made-up key and hands out their preimages. The tests run the spec's test vectors and use no network.
