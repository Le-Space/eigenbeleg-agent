# API

Back to the [README](../README.md).

## Try the hosted API

A public instance runs at **https://eigenbeleg.le-space.de** (mainnet payments only: USDC on NEAR, `/llms.txt` says what it takes; open source, AGPL). The paid API is for **businesses only** (§ 14 BGB), under the terms of business at [`/ui/#agb`](https://eigenbeleg.le-space.de/ui/#agb); prices include 19% German VAT. An instance set up for it issues an **e-invoice** for every request paid with x402 ([below](#the-invoice)); one that is not sends an invoice on request, and `GET /` and `/llms.txt` say which of the two holds. Private persons use the web UI, free. Prices: by the document asked for: the Eigenbelege 0.005 USDC per request on NEAR (and Base), 0.10 USDC on Ethereum; the Kontoauszug 0.10 USDC, 1.00 USDC on Ethereum; both (`beide`) the sum. A year's subscription is 12 × that, in USDC (a Kontoauszug, the default: 1.20 USDC, on Ethereum 12.00 USDC) ([`packages/pipeline/src/prices.js`](../packages/pipeline/src/prices.js), the one list the API, `/llms.txt` and the page use).

```bash
curl -s https://eigenbeleg.le-space.de/
```
You should see the service, its prices per payment network with the recipients, the building blocks (`near`, `akash`, `nyx`, `filecoin`, `doichain`, `bitcoin`, `hedera`, `solana`, `filecoin-pay`, `aleph`; `ethereum` and `base` where it has an Alchemy key), the licence and the source link.

```bash
curl -s https://eigenbeleg.le-space.de/blocks/near/check
```
You should see `"ok":true`: the NEAR building block, checked against live data.

```bash
curl -si -X POST https://eigenbeleg.le-space.de/eigenbeleg -H 'content-type: application/json' -d '{"chain":"near","network":"mainnet","addresses":["relay.aurora"],"period":{"from":"2026-11-01","to":"2026-11-01"},"payer":{"name":"Wolkenfabrik Hosting GmbH","address":"Musterstraße 1\n12345 Beispielstadt"}}'
```
You should see `HTTP/2 402` and a `payment-required` header (base64 JSON, x402 v2). Before paying, the request was checked: change `chain` to `dogecoin` and you get a `400` instead.

With a mainnet account holding USDC, the agent pays it: add `--api https://eigenbeleg.le-space.de` to `npm run agent` (a real payment; `AGENT_BUDGET` caps it). To try payments without real money, use the test route on the hosted API: `--api https://eigenbeleg.le-space.de/testnet --network testnet` pays in testnet USDC for testnet addresses only ([the test route](deploy.md#the-test-route-in-production-too)), or run your own API on testnet ([x402.md](x402.md#your-own-api-on-near-testnet)).

## Routes

| | |
| --- | --- |
| `GET /` | What the service is, the price and how to pay (JSON). A browser (`Accept: text/html`) is redirected to `/ui/` instead; `curl`, `fetch` and agents get the JSON (and a pointer to `/llms.txt`) |
| `GET /blocks` | The building blocks by chain, with version and data source |
| `GET /blocks/<chain>/check` | A live check of that block against public data (cached 10 min) |
| `POST /eigenbeleg` | The self-issued receipts and the account statement, behind the paywall. An empty request without a payment (no body, or `{}`) gets the 402: the price of the default document and, in its `bazaar` extension, what to send |
| `GET /eigenbeleg` | The same 402, for catalogues that look before they post; a GET buys nothing (405 when it carries a payment) |
| `POST /eigenbeleg/preview` | Free: the summary (self-issued receipt numbers, positions, total, account statement balances) for the same body **without** `payer` (a body with `payer` is refused); 10 per minute per IP |
| `POST /eigenbeleg/challenge` | Free: for the same body as the paid request, per address a challenge to sign with the account's key, for the optional proof of control (`control`, [below](#proof-of-control)); 10 per minute per IP |
| `POST /eigenbeleg/subscribe` | A subscription ([#20](https://github.com/Le-Space/eigenbeleg-agent/issues/20)): twelve monthly account statements by mail, paid once; the same body with `email` and without `period`. Only where the instance offers mail and subscriptions |
| `POST /eigenbeleg/subscribe/<months>` | The same for 1 to 12 months in advance, at months × the price of one request |
| `GET /eigenbeleg/subscribe/<id>/cancel?token=…` | The link in every subscription mail: deletes the subscription |
| `GET /invoice/<transaction hash>?key=…` | Free: the invoice of a paid request again ([below](#the-invoice)), for the key the paid answer gave; `&format=xml` for the XML alone. Only where the instance issues invoices; 10 per minute per IP, no listing |
| `GET /ui/` | The web UI (a static PWA that talks to none of these routes), when `npm run web:build` has run |
| `GET /health` | `ok`, the paywall's mode, and which build answers: `version`, `commit`, `built` (the commit's instant). `GET /` names the same, `/openapi.json` carries them as `info.version`, `x-commit`, `x-built`. The page's footer shows the same commit: page and API are one image |
| `GET /llms.txt` | For agents: what is sold, the price, the x402 steps and the body, as plain text |
| `GET /openapi.json` | For tools: the API as OpenAPI 3.1, with the body's JSON Schema, this instance's chains and its price (`x-payment-info`). Every 402 of `POST /eigenbeleg` carries the same schema and an example (the x402 `bazaar` extension), so a client learns what to send from the 402 itself |
| `GET /ui/?lang=en` | The page in English under its own address, the text in the markup: for search engines (canonical, `hreflang`, structured data) and for a link someone shares. `/ui/` is the German page (and `x-default`); `?lang=de` shows it too, with `/ui/` as its canonical |
| `GET /robots.txt`, `GET /sitemap.xml` | For crawlers, when the UI is built: what may be read (not the cancel links of subscriptions) and the page's three addresses |

```json
{
  "chain": "near",
  "network": "testnet",
  "addresses": ["my-eigenbeleg-agent.testnet"],
  "period": { "month": "2026-11" },
  "format": "pdf",
  "document": "eigenbelege",
  "payer": { "name": "Wolkenfabrik Hosting GmbH", "address": "Musterstraße 1\n12345 Beispielstadt" },
  "number": "EB-2026-007",
  "statementNumber": "KA-2026-11",
  "includeKinds": ["storage"],
  "logo": false,
  "chart": true
}
```

## The request body

`chart` (`true` unless given) draws the diagram above a statement's bookings; `false` leaves it out. `issuerLogo` (optional) is the payer's own logo, a PNG or JPEG file as plain base64 text: drawn top right in the head of every self-issued receipt as a letterhead, fitted into 200 × 70 pt, beside or without the chain's mark (`logo`); an account statement or usage statement carries none (`@le-space/eigenbeleg` 0.6.0). At most 512 kB and 2048 pixels a side, at most 6 times as wide as high and twice as high as wide; no SVG, GIF or CMYK; a transparent PNG is laid on white, a JPEG loses its EXIF. It is never logged and is used for that one answer; the preview checks it and draws nothing. A subscription with self-issued receipts (`document` `eigenbelege` or `beide`) keeps it, encrypted with its other details, until the last statement or the cancellation; one of statements alone keeps none, as no statement draws it. A picture sent with the preview is kept for 24 hours where the instance has `LOGO_DIR` (or `SUBSCRIPTION_DIR`): the preview answers with `issuerLogoId` and `issuerLogoUntil`, and the paid request or the subscription takes `issuerLogoId` instead of the picture. The file is encrypted with a key made from that id, and an hourly sweep deletes it after a day. On the web UI the file is chosen beside name and address and never leaves the browser; on the command line it is `--issuer-logo FILE`. `document` says what you get, and you get only that: `eigenbelege` (the default; one page per transaction), `kontoauszug` (one per address; a wallet's network fees of a month stand as one collective line from two on, every fee in the statement's annex and in the CSV, column *Sammelposten*: [documents](documents.md#what-the-account-statement-contains)), or `beide` when you ask for both. `includeKinds` names the kinds that go on a self-issued receipt; **by default none** ([#116](https://github.com/Le-Space/eigenbeleg-agent/issues/116)): network fees, rewards, own transfers, swaps and refundable deposits are documented by the account statement, and a self-issued receipt is only for value consumed where nobody invoices (see [documents.md](documents.md#what-goes-on-it)). On `near`, `ethereum` and `base` the contract heuristic puts a payment that went to a contract and brought nothing back on a receipt ([documents.md](documents.md#payments-to-contracts-near-ethereum-base)); the CSV gives every line's reason, and with none found the paid route answers `422` `no-eigenbeleg-in-period` before settlement. On the other chains, with no kind, `eigenbelege` is refused with `422` and `"code": "no-eigenbeleg-needed"` before any `402`, and `beide` gives the account statement alone, at its price, with `noEigenbeleg` in the JSON. With kinds named and none of them in the period, the paid route answers `422` (`"code": "no-eigenbeleg-in-period"`) before the payment is settled. `format`: `pdf` gives one document as the file (an account statement as PDF for one address); `json` gives what `document` names – the self-issued receipts as `pdf` (base64), the statements as `kontoauszuegePdf` – plus the CSV and a summary (self-issued receipt numbers, totals, each statement's balances and whether they reconciled; for `aleph`, `filecoin-pay` and `akash` the monthly consumption receipts as `consumption`: number, account, month, the statement named, the lines per resource, rail or deployment and the total – [documents](documents.md#the-monthly-consumption-receipt-aleph-credits-filecoin-pay-akash)); `csv` gives the CSV; `zip` gives every file of `document` in one ZIP (both documents and several addresses too), and its first entry is `HINWEIS.txt` (`NOTICE.txt` for `documentLanguage` `en`): the test phase's notice, chain, period, the number of addresses, when and by which build (version, commit) the files were made, the terms (`/ui/#agb`, sections 3, 9 and 9a) and eigenbeleg@le-space.de, never an address, an amount or a name. The notice is not printed on the documents themselves. `period` is `{ month }` or `{ from, to }`, at most 92 days, finished days only (a period reaching today ends yesterday). `logo` (`false` unless given) draws the chain's mark beside the title: very small on a self-issued receipt, larger on an account statement or usage statement (NEAR, Akash, Filecoin, Aleph; `@le-space/eigenbeleg` 0.6.0). The request is checked **before** a price is named: a wrong chain, address or period gets a `400`, not a `402`.

## Proof of control

[#145](https://github.com/Le-Space/eigenbeleg-agent/issues/145): chain data is public, so anyone can order a statement for any account. Without a proof the statement says *Kontrolle des Kontos: nicht nachgewiesen*: the holder is what the requester stated. Where the person holds the account's key, the statement can say that control was shown, on Ethereum, Base, NEAR, Hedera and Bitcoin (those of them this instance serves):

1. `POST /eigenbeleg/challenge` with the very body that is to be paid for (`document` `kontoauszug` or `beide`). Per address it answers `account`, `standard`, `message`, `expiresAt` and `how`; on NEAR also `nep413` (`recipient`, the nonce in hex and base64). The message names this instance's host, the account, chain, period and holder, in ASCII; its nonce carries an HMAC under the server's `CONTROL_SECRET`, so nothing is kept. It holds ten minutes.
2. The person signs the message, unchanged, in their own wallet: EIP-191 `personal_sign` on Ethereum and Base; NEP-413 `signMessage` with a full-access key on NEAR; `hedera_signMessage` on Hedera (ED25519 or ECDSA); BIP-322 (P2WPKH, P2TR) or a BIP-137 signed message (P2PKH, P2SH-P2WPKH, P2WPKH) on Bitcoin. Never a seed phrase or private key.
3. `POST /eigenbeleg` with the same body and `"control": { "<address>": { "message": "…", "signature": "…", "publicKey": "…" } }` (`publicKey` for NEAR, `ed25519:…`). The proof is checked before the 402: the challenge is this instance's, for exactly this account, chain, period and holder, not expired, and the key controls the account (on NEAR a full-access key of the account at the RPC, on Hedera the account's key at the Mirror Node, on EVM and Bitcoin the address recovered from the signature). A refused proof is a 400 with a code (`control-signature-invalid`, `control-challenge-expired`, `control-challenge-invalid`, `control-key-not-of-account`, `control-key-unsupported`, `control-address-unsupported`), a failed key lookup a 502 (`control-lookup-failed`); neither costs anything.

The statement then prints when and by which standard control was shown, the public key, the challenge's SHA-256 and a QR code of challenge and signature, so a tax adviser can check it without trusting this server. It shows control of the key at that moment, not who owns the account in law. The summary's `kontoauszuege[].control` says the same (`{ "shown": false }` without a proof). Not in the preview, not in a subscription. The verification is the package [@le-space/control](https://github.com/Le-Space/belege/tree/main/packages/control) (browser and Node).

## The invoice

[#124](https://github.com/Le-Space/eigenbeleg-agent/issues/124): where the operator has set it up (`INVOICE_KEY` and the seller's details, [deploy.md](deploy.md#environment)), every request paid with x402 gets its invoice once the payment is settled, and so does a subscription. It is an **e-invoice**: ZUGFeRD / Factur-X, one PDF/A-3b page with the EN 16931 XML embedded (`factur-x.xml`), which a bookkeeping program reads without typing. It names the seller with its tax details, the payer as the buyer (name and address as sent; `payer.country`, a two-letter ISO code, where the address is not in Germany), a consecutive number, the day, the service and its period, net, 19% VAT and gross in EUR, the paid token amount with the day's rate and its source, the network and the transaction hash, and that it is paid.

The amounts follow the payment: the token amount at the day's EUR rate is the gross, and net and VAT are the whole cents whose sum is nearest to it. A request for 0.005 USDC is less than half a cent, so its invoice says 0.00 EUR and names the token amount; nothing is rounded up.

Where it is:

| Answer | The invoice |
| --- | --- |
| JSON | `invoice`: `{ number, date, net, vat, gross, currency, file, pdf (base64), url }` |
| ZIP | one more file, `Rechnung-<number>.pdf`, named in the bundle's notice |
| one PDF or the CSV | the headers only: fetch it from the link |
| by mail | one more attachment |

Every paid answer carries the headers `X-Eigenbeleg-Invoice` (the number) and `X-Eigenbeleg-Invoice-Url` (the link to fetch it again). The link is `GET /invoice/<transaction hash>?key=<key>`: free, no payment, as often as needed; `&format=xml` gives the XML alone. The key is 32 random bytes that only the paid answer carries. The transaction hash alone opens nothing, because a hash is public on its chain; an unknown hash, a wrong key and no key get the same 404, and there is no listing. Keep the link: the server holds only a hash of the key and cannot give it out again.

Nothing is issued for the preview, the test route, a refused request or a payment that did not settle, and no number is used up by them: the number is taken only after the settlement. If the day's rate cannot be read, the request fails with 502 before the payment is taken. A payment by the operator's own agent (`INVOICE_OWN_PAYERS`) gets no invoice.

What the server keeps for it is in [privacy.md](privacy.md): the invoice itself, encrypted, and nothing of the documents.

## By mail

With `email` in the body the files also go as attachments to that address once the payment is settled (stable names and subject, for a document management system's inbox); the address is used for that one mail. `language` (`en`, the default, or `de`) is the language of that mail and of the subscription's mails; the documents' own is `documentLanguage` (`de`, the default, or `en`). Only where the instance has `SMTP_URL`.

## The subscription

[#20](https://github.com/Le-Space/eigenbeleg-agent/issues/20): `POST /eigenbeleg/subscribe` takes the same body with `email` and without `period` (`document` is `kontoauszug` by default; `eigenbelege` or `beide` work too, with the same rule for `includeKinds`: no kind, `eigenbelege` is refused and `beide` becomes a subscription of statements, priced as such. A subscription keeps the `includeKinds` it was bought with, so one bought before #116 goes on with the kinds of that time) and sells twelve months at once, at `PRICE_SUBSCRIPTION` or twelve times the price of the document (1.20 USDC for a Kontoauszug at $0.10, 0.06 USDC for the Eigenbelege); `POST /eigenbeleg/subscribe/<months>` sells 1 to 12 months in advance, always at months × the price of one request. From the 2nd of each month the API makes the statement for the month before and mails it; the answer and every mail carry a cancel link that deletes the subscription (no refund of the remaining months). The subscription is the one thing the API keeps: chain, network, addresses, payer, e-mail address and options, one encrypted file each (`SUBSCRIPTION_KEY`, AES-256-GCM) in a volume, until the last statement or the cancellation. A failed run is retried hourly; after three days the subscriber gets a mail about it, once. The agent subscribes with `npm run agent -- --subscribe … --email …` (`--months 3` for three months in advance) and keeps the cancel link in `subscription-<id>.json`.
