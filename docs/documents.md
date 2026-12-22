# The documents: self-issued receipt and account statement

Back to the [README](../README.md).

## What a self-issued receipt contains, and why

One self-issued receipt per transaction, as Belege writes them (`EB-2026-007`, `EB-2026-008`, … counted up from the number you pass):

| On the self-issued receipt | Why |
| --- | --- |
| Number from **your own range** | The service stores nothing, so you pass the first number yourself. |
| **Payer and issuer**: name, postal address, own payment addresses | You issue it, for your own payments, from your own addresses. |
| The fixed note: *"Eigenbeleg. Für diese Zahlung gibt es keinen Fremdbeleg: Empfänger ist ein Peer-to-Peer-Netzwerk ohne rechnungsstellende Organisation. Ausgestellt vom Zahlenden auf Grundlage der öffentlichen Transaktion …"* | States what kind of document this is. |
| The transaction: date and time (UTC), the **full hash**, **Von** (your address) and **An** (the full recipient address), the explorer link and a **QR code** of it | Anyone can check it from paper. |
| **Every movement** of the transaction (payment, gas; what is not on the self-issued receipt greyed, with the reason), quantity with all decimals, EUR rate, EUR value | Nothing of the transaction is left out. |
| Amount in EUR (rounded to cents; the exact value below it), "Was wurde bezahlt", "Warum kein Fremdbeleg" | The amount to book and the reason. |
| **Rate source** (CoinGecko's price at 00:00 UTC of the day, named `CoinGecko, Kurs <day> 00:00 UTC`; else the volume-weighted average price of Kraken's daily candle, `Kraken, VWAP <day> UTC`; a day older than Kraken's candles, its first trade at or after 00:00 UTC, `Kraken, Kurs <day> 00:00 UTC`; `@le-space/rates`, the same rule as Le Space Belege, see below) | The rate can be looked up again. |
| "Dies ist keine Rechnung …" and a signature line | It is your document, not ours. |

### Which rate of the day

The rule is the one of `@le-space/rates`, the package Le Space Belege values its payments with, so both give a day the same rate. Since `@le-space/rates` 0.13.0 (December 2026):

- **CoinGecko** (asked first): its daily snapshot at 00:00 UTC, as before.
- **Kraken** (where CoinGecko has no rate, e.g. a day older than its 365 days): the **volume-weighted average price (VWAP)** of Kraken's daily candle of that UTC day; before, the candle's open. The document names it `Kraken, VWAP <day> UTC` instead of `Kraken, Kurs <day> 00:00 UTC`.
- A day **older than Kraken's 720 daily candles**: Kraken's first trade at or after 00:00 UTC of that day, as before, still named `Kraken, Kurs <day> 00:00 UTC`.
- A source that is **not reached** (an HTTP 429 or 5xx, Kraken's "Temporary lockout" or "EService:Unavailable", no answer within 20 s) is told apart from a day without a rate: the ECB and Kraken are asked again after a pause, the other source is still tried, and at most four requests go to one host at a time. Where no source gives the day, the movement stays without a value, as before.

Documents made from now on may therefore show a slightly different EUR value for a day valued from Kraken. Documents made earlier are not changed: each states its rate and the rate's source, which stays true for it.

**A day without a rate** ([#64](https://github.com/Le-Space/eigenbeleg-agent/issues/64)). Where no source has a rate for an asset on a day (CoinGecko and Kraken both without it), a payment of a kind you asked for is not on a self-issued receipt: it has no amount to book. It is not dropped silently. The CSV's *Hinweis* says *kein Kurs für NEAR am 2026-11-01 (keine Kursquelle hatte den Tag) – nicht auf dem Eigenbeleg, bitte nachtragen*; before, it wrongly said *unbekannter Token*. The JSON summary lists each one in `unvalued` (hash, day, kind, asset, amount), and the page shows *Ohne Kurs*. Each account statement's asset says how many of its bookings have no value (`unvalued`). Add those payments by hand, or ask again once the source has the day.

### Another currency than EUR

[#72](https://github.com/Le-Space/eigenbeleg-agent/issues/72): `currency` (`--currency` on the command line, a dropdown on the page) takes EUR (the default), USD, CHF, GBP, SEK, NOK, DKK, PLN, CZK, HUF, RON, ISK, TRY or RUB. Every value is then the euro rate of the day times that currency's official rate of the same day – the ECB's euro reference rate (or the last one before it), USD too, for RUB the Bank of Russia's; only the crypto leg is CoinGecko's or Kraken's – and each position names both legs with source and day. The column heads, sums and the CSV say the currency; there is no second EUR column. The JSON keeps its field names (`totalEur`, `eur`) with `currency` beside them. The documents' language is `documentLanguage` (below). Doichain's reference value stays in EUR per DOI; in another currency it is taken times the euro in that currency on the day, both named.

### Documents in English

`documentLanguage` (`--document-language` on the command line, *Sprache der Dokumente* on the page) is `de`, the default, or `en`: the same self-issued receipts, account statements and CSV with English words, a decimal point and thousands commas, the currency's code after an amount and ISO dates; English throughout, the names too (*Self-Issued Receipt*, *Account Statement*, *Usage Statement*). It is not `language`, which sets only the mail's language and defaults to English. For German books keep `de`: a German tax office may ask for a translation of a document in another language (§ 87 AO).

## What the account statement contains

One statement per own account and period (`KA-2026-11-01`), like a bank's: the holder's address top left, statement number, period, chain and date top right, then one section per asset (NEAR, USDC, AKT, FIL, …):

- **Kontostand am … (Beginn)**, then every booking: Buchungstag (with time), Vorgang (kind, to or from whom, short hash, the self-issued receipt's number where there is one), **Soll**, **Haben**, running **Saldo**, EUR value at the day's rate;
- **network fees collected** (@le-space/eigenbeleg 0.13.0, belege#1044): from two network fees of the wallet in a month on, they stand as one line *Netzwerkgebühren · n Transaktionen · −x €* (in English *Network fees · n transactions*), dated on the last fee, named `NG-<month>-<asset>`; the running balance stays exact, and an **annex** after the sections lists every fee with date and time, transaction hash, quantity, value and rate. A single fee stays a line of its own;
- **Summe** of debits and credits, **Kontostand am … (Ende)**;
- **the check**: on NEAR, the balances before and after the period are read from the **archival node** at the exact block, and the closing balance must equal opening balance plus bookings – shown green as *abgestimmt*, or the difference in red. On Akash and Filecoin, whose public nodes keep no old balances, opening and closing balance are derived from today's balance less every movement since, and the statement says so;
- outgoing, incoming and network fees (expense) in EUR.

It says plainly that it was made by the account holder from public chain data and is **no document of a bank**.

Below that, **Kontrolle des Kontos**: *nicht nachgewiesen* by default (the holder is what the requester stated); with a proof of control ([api.md](api.md#proof-of-control), #145) it says when and by which standard (EIP-191, NEP-413, `hedera_signMessage`, BIP-322, BIP-137) control of the account's key was shown, the public key, the challenge's SHA-256 and a QR code of challenge and signature, to check it again without this server.

### Every token on Ethereum and Base

[#93](https://github.com/Le-Space/eigenbeleg-agent/issues/93): the account statement has a section for ETH, one for each listed token (USDC, ALEPH), and one for every other ERC-20 token the address sent on, named by its contract – *XYZ (laut Token-Vertrag 0x…)*, as the symbol and decimals are only what the contract says of itself. A token the address only received (an airdrop, often spam) is left out unless the request names its contract in `tokens` (up to 50; `"tokens": ["0x…"]`); a token calling itself like a listed one (USDC, ETH, …) never comes in. Such a token is valued by its contract only: CoinGecko's price for that contract, else its deepest Uniswap pool against ETH or USDC at the booking's block (through Alchemy, with the same key), else not at all; the statement says which. The JSON summary names its `contract` beside the asset.

**Aleph Cloud credits** get the same layout as a **usage statement** (`VA-2026-08-01`, one per Ethereum address and whole finished month): opening balance, purchases and transfers of credits, the consumption per day and resource (storage in one line, each instance or program in its own, named from its message), closing balance. A *Monatsübersicht* at the top gives the month in sums, as the books take it: consumption per resource and in all, credits bought, transfers in and out, in credits and EUR; the JSON summary has them as `monthly` ([#24](https://github.com/Le-Space/eigenbeleg-agent/issues/24)). The balances are Aleph's balance now less its summary since (derived). Credits have no market rate: each day's consumption is valued at the USD price per credit of the last purchase on or before that day (else Aleph's list price, 1 USD per 1,000,000 credits) and the ECB's USD rate of the day (`@le-space/rates/aleph-credits`); the statement says so. The **purchase of credits** is a prepayment: a transfer into the prepaid balance, documented by this statement. Its self-issued receipt per purchase (*Kauf von Guthaben (Credits)*, what was paid – in ALEPH: the ALEPH that left the wallet (credits paid for × the purchase row's price, which is ALEPH per credit, never dollars) at the token's rate of the day; in ETH: the ETH that left the wallet at its rate of the day (since `@le-space/chains` 0.17.1); in USDC: the dollars at the ECB rate of the day – with the token and chain it was paid with and the paying transaction's hash linked on Etherscan or Basescan, [#23](https://github.com/Le-Space/eigenbeleg-agent/issues/23)) comes only when asked for with `includeKinds: ["swap"]`, for books that take the purchase as the expense; then the consumption receipt below is not booked as well. **Filecoin Pay** gets the same usage statement: each settlement with a storage provider per rail, the deposits into and withdrawals from the contract's balance.

**The purchase's amount is checked** ([#64](https://github.com/Le-Space/eigenbeleg-agent/issues/64)). Aleph sells credits at its list price, so a purchase paid in a token is compared with the credits it brought in, at the dollars a credit cost and the ECB rate of the day. One more than 5 times above or below that is not believed: Aleph's credit history has rows of an earlier form whose `price` is no tokens per credit, and taken as such it says thousands of times the tokens the transaction moved. Such a purchase is booked at the list price in USD instead; the rate's source on the receipt and in the CSV says *nach Alephs Listenpreis bewertet … unplausibel, bitte mit der Transaktion prüfen*, the JSON summary names it in `priceChecks`, and the page shows *Unplausible Beträge*. Check it against the paying transaction before booking it.

**Documents issued before the fixes.** Until 21 Nov 2026 a purchase paid in ALEPH was valued as if the row's price were dollars per credit: its receipt, and the value of the consumption on every later day until the next purchase in a dollar token (usage statement and consumption receipt), were some 40 to 150 times too high. Until this check (#64) a purchase in a row of the earlier form could come out far too high on a receipt asked for with `includeKinds: ["swap"]`. Documents for months with an Aleph purchase that were made in those times should be made again and the old ones replaced in the books; consumption-only months after a purchase in USDC are not affected.

### The monthly consumption receipt (Aleph credits, Filecoin Pay, Akash)

A self-issued receipt only where value was consumed and nobody invoices it ([#116](https://github.com/Le-Space/eigenbeleg-agent/issues/116)). Buying a prepaid balance – Aleph credits, a deposit into Filecoin Pay, a deposit into an Akash deployment's escrow – is a transfer into a prepaid asset, documented by the statement; the expense is what the balance paid for. So with `document: "eigenbelege"` (or `beide`) each account gets **one self-issued receipt per whole finished month** of the period, *Verbrauch August 2026 – kein Rechnungssteller*:

| Chain | A line is | Valued | The details are on |
| --- | --- | --- | --- |
| `aleph` | a resource (storage; each instance or program) | as the usage statement: USD per credit of the last purchase (else the list price) × the ECB's USD rate of the day | the usage statement `VA-…` (per day and resource) |
| `filecoin-pay` | a rail (service and provider) | USDFC at the day's USDC rate | the usage statement `VA-…` (each settlement) |
| `akash` | a deployment (dseq) | ACT at 1 USD (burn-mint) × the ECB's USD rate of the month's last day | the receipt itself (term, total paid, share); the escrow deposits on the account statement `KA-…` |

Each line gives the entries it sums, its period, the quantity and the value; the receipt gives the total, the number of the statement it refers to, why nobody invoices it and that the purchase of the balance was a prepayment. It is numbered after the payments' own receipts of the request (`EB-2026-001` …), the CSV lists every usage entry under its number, and the JSON summary has it as `consumption` (number, account, month, statement, lines, total). A month only partly in the period, and an account without consumption in a month, get none.

**Akash: what is read and what is missing.** The lease payouts come from an Akash node's deployment list (closed deployments too): each deployment's escrow says what it paid its providers **in all** (`transferred`), and its creation and last settlement; their times come from the Akash Console indexer (`@le-space/chains/akash-deployments`, the same reading and the same spreading as Le Space Belege's Akash usage statement). The chain keeps no payouts per month, so a deployment's total is spread evenly over its time up to its last settlement, and the receipt says so. Not counted: what an active deployment used since its last settlement (it comes with the next one, and a later settlement spreads the total anew, so a month read later can differ), and escrows paid in AKT before ACT. Exact monthly payouts would need the settlement events per block (an archive node), which no public Akash node keeps.

## PDF/A-2b

Both files are **PDF/A-2b** (fonts embedded, sRGB output intent, XMP metadata) for archiving. [veraPDF](https://verapdf.org) checks them with `PASS … 2b`:

```bash
docker run --rm -v "$PWD/out/demo:/data" verapdf/cli:latest --flavour 2b --format text /data/EB-2026-001.pdf /data/KA-2026-11-01.pdf
```

## What goes on it

A self-issued receipt only where bookkeeping needs one: where value was **consumed** and nobody invoices it ([#116](https://github.com/Le-Space/eigenbeleg-agent/issues/116)). Everything else is documented by the account statement, as a bank statement documents a bank's fees and interest:

| Kind | Document | Why |
|---|---|---|
| Network fee (gas, miner fee) | statement only | like a bank fee |
| Staking or mining reward | statement only | like interest |
| Own transfer | statement only | no expense |
| Swap, wrap, bridge (and Aleph's purchase of credits) | statement only | an exchange of assets, or a prepayment |
| Refundable deposit (storage deposit, escrow) | statement only | it comes back |
| Payment for a service consumed, nobody invoices | **self-issued receipt** | no invoice exists |
| Payment to someone who invoices | statement only | the invoice is the document |

So **by default only consumption goes on a self-issued receipt**: the month's consumption of Aleph credits, Filecoin Pay and Akash leases (above, for whole finished months), and on NEAR, Ethereum and Base a payment to a contract that brought nothing back (below). Where there is neither – every other chain, or no whole month in the period – a request for `document: "eigenbelege"` alone is refused before anything is paid (the API answers 422 with `"code": "no-eigenbeleg-needed"`, no 402): *Für diesen Zeitraum ist kein Eigenbeleg nötig: Gebühren, Erträge, Depots und Tausch belegt der Kontoauszug.* A request for `beide` gives the account statement alone, at the statement's price, and says so (`noEigenbeleg` in the JSON). Asked for kinds that have no movement in the period, the paid route answers 422 (`"code": "no-eigenbeleg-in-period"`) before the payment is settled: nothing is charged for an empty result.

Whoever wants receipts for these kinds all the same (a tax adviser who asks for them, say) names them: `includeKinds: ["fee","storage","swap","transfer"]`; each block lists the kinds its chain has as `kinds` in `GET /blocks` (storage deposits exist on NEAR only). A transfer to another account may well be to a company that invoices, so include it only for payments that have no invoice. Some movements are never on it: transfers between your own addresses, incoming payments, failed transactions (only their fee counts), and tokens without a trusted price (airdropped spam tokens are common).

Every movement is in the CSV, with the reason it is not on a self-issued receipt: *Netzwerkgebühr – belegt durch den Kontoauszug*, *Speicherhinterlegung (erstattbar) – belegt durch den Kontoauszug*, *Tausch – belegt durch den Kontoauszug*, *Staking-Ertrag (wie Zinsen) – belegt durch den Kontoauszug*, *Kauf von Credits (Vorauszahlung) – …*, or the reasons above (own transfer, incoming, failed, payment to an account).

### Payments to contracts (NEAR, Ethereum, Base)

A payment for a service straight to a protocol – a name registered, a relayer's or an intents fee kept by a contract – has no invoice. The **contract heuristic** finds such payments; it is shared with Le Space Belege as [`@le-space/classify`](https://github.com/Le-Space/belege/tree/main/packages/classify). Every outgoing transfer or contract call goes through these steps, and the first that applies decides:

1. to an **own address** (any address of the request) → own transfer, statement only;
2. **something comes back in the same transaction**. Another asset coming back means a swap, wrap or deposit: statement only. The same asset coming back from the recipient is a refund. It is netted, and a payment refunded in full is nothing;
3. to a **known contract** (one list per chain, MIT, each address read from the project's own documents). A router, a wrapped token, a bridge or an own balance in a payment contract is documented by the statement. A known service (ENS's registrars) is consumption, and the receipt names it;
4. **refunded in full later** by the same recipient in the same asset, within the period → statement only;
5. the recipient **holds no code** (Ethereum/Base: `eth_getCode`; NEAR: an account without a contract) → a payment to a person or a company, who may invoice: ask for their invoice; statement only;
6. what remains – value that went to a contract for good and brought nothing back – is a **candidate for consumption** and gets a self-issued receipt.

The check is never certain: a contract may belong to a company that invoices. That is why the CSV's *Hinweis* column gives the reason for **every** line, on a receipt or not, and the receipt names its recipient and that reason under *Warum kein Fremdbeleg*. Drop a line you have an invoice for. Whether a recipient holds code is asked where the chain is read already (Ethereum and Base through Alchemy, NEAR through the FastNEAR RPC), once per recipient. A recipient that could not be checked gets no receipt, and its line says so.

On these chains a request for the receipts alone is taken; whether a payment was consumption is known only after reading. If there is none, the paid route answers 422 (`no-eigenbeleg-in-period`) before the payment is settled, and `beide` gives the statement alone with `noEigenbeleg`. Naming `transfer` or `call` in `includeKinds` still puts every payment of that kind on a receipt, except own transfers.

## The CSV

**The CSV** has semicolons, decimal commas, UTF-8 with BOM and CRLF line ends, so a German Excel opens it as it is. There is one line per movement: number, position, date, time, chain, network, own address, kind, direction, counterparty, asset, token contract, quantity, rate, EUR value, rate source, hash, explorer link, whether it is on the self-issued receipt, the reason when it is not, and last the collective line a network fee is in on the account statement (*Sammelposten*, e.g. `NG-2026-11-NEAR`; empty for every other movement): each fee stays a line of its own here. Cells that a spreadsheet would read as a formula are defused.
