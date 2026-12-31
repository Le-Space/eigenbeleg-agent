// SPDX-License-Identifier: AGPL-3.0-or-later
// The paid route, described for machines: the body it takes as a JSON Schema,
// an example, and from them
//   - the discovery hints in every 402 (x402's `bazaar` extension, paywall.js):
//     a client or a crawler that asks the route learns what to send without
//     reading prose;
//   - GET /openapi.json (app.js): the whole API as OpenAPI 3.1.
//
// One description, kept beside the check it describes (packages/pipeline
// src/request.js): describe.test.js sends the example through that check.
//
// A catalogue such as the x402 Bazaar lists a route when a facilitator that
// keeps one settles a payment for it. By itself this API is its own
// facilitator, and then these hints put it into no such catalogue; they are
// what any reader of the 402 gets. Where the instance has Coinbase's
// facilitator settle its payments on Base (@le-space/pay, only with a CDP API key),
// Coinbase gets these hints with each of those payments and lists the route
// from them. Its catalogue keeps out a text that reads as an instruction to
// an agent, so every description here says what a field is, never what a
// reader should do (describe.test.js).

import { CURRENCIES } from '@eigenbeleg/pipeline/request';
import { byDocument } from '@eigenbeleg/pipeline/prices';
import { CHAIN_FAMILIES } from '@le-space/control';

/** The chains a proof of control is checked for (#145). */
export const CONTROL_CHAINS = Object.keys(CHAIN_FAMILIES);

/** The body of POST /eigenbeleg; `chain` is one of GET /blocks. */
export const REQUEST_SCHEMA = /** @type {const} */ ({
	type: 'object',
	properties: {
		chain: { type: 'string', description: 'The blockchain, one of GET /blocks (near, akash, nyx, filecoin, doichain, bitcoin, hedera, solana, filecoin-pay, aleph; ethereum and base where the instance has them).' },
		network: { type: 'string', enum: ['mainnet', 'testnet'], description: 'Where the payments were made. Default mainnet.' },
		addresses: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 10, description: 'One to ten own addresses of the payer on that chain.' },
		period: {
			type: 'object',
			description: 'Either { month: "YYYY-MM" } or { from, to } as YYYY-MM-DD; finished days only, at most 92.',
			properties: { month: { type: 'string', pattern: '^\\d{4}-\\d{2}$' }, from: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, to: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } }
		},
		format: { type: 'string', enum: ['pdf', 'csv', 'json', 'zip'], description: 'pdf (default), csv, json: every file, PDFs as base64, or zip: every file in one ZIP, first HINWEIS.txt (NOTICE.txt for documentLanguage en) with the test phase\'s notice, period, number of addresses, time, build and the terms; never an address, an amount or a name.' },
		document: { type: 'string', enum: ['eigenbelege', 'kontoauszug', 'beide', 'self-issued-receipts', 'account-statement', 'both'], description: 'In English too: self-issued-receipts = eigenbelege, account-statement = kontoauszug, both = beide. One Eigenbeleg per transaction (default; only for the kinds in includeKinds), the Kontoauszug per address (a wallet\'s network fees of a month, from two on, as one collective line with every fee in its annex; the CSV keeps each fee, column Sammelposten), or both (format json only).' },
		payer: {
			type: 'object',
			description: 'Printed on the documents; never logged. Where the instance issues invoices (GET /: invoice), also the buyer on the invoice of the payment, which is kept as an issuer must keep invoices; otherwise used for this response only and never stored.',
			properties: { name: { type: 'string', minLength: 2, maxLength: 200 }, address: { type: 'string', minLength: 5, maxLength: 500, description: 'The postal address.' }, country: { type: 'string', pattern: '^[A-Z]{2}$', description: 'Optional: the buyer\'s country on the invoice, ISO 3166-1 alpha-2. DE unless given or named in the address\'s last line.' } },
			required: ['name', 'address']
		},
		number: { type: 'string', maxLength: 40, description: 'Optional: the first number of the payer\'s own range, e.g. EB-2026-001.' },
		statementNumber: { type: 'string', maxLength: 40, description: 'Optional: the number of the Kontoauszug.' },
		includeKinds: { type: 'array', items: { type: 'string', enum: ['fee', 'storage', 'transfer', 'call', 'swap'] }, description: 'Optional, none by default: the kinds to put on an Eigenbeleg all the same, of those the chain has (GET /blocks). By default an Eigenbeleg only for value consumed where nobody invoices; network fees, rewards, own transfers, swaps and refundable deposits are documented by the Kontoauszug. On near, ethereum and base the contract heuristic (#116) puts a payment on an Eigenbeleg that went to a contract and brought nothing back (not to an own address, a known router, wrap or bridge, refunded, or to an account without code); every CSV line names its reason. Elsewhere, with no kind and no whole month of consumption (aleph, filecoin-pay, akash), document eigenbelege is refused before any payment (422, code no-eigenbeleg-needed) and beide gives the Kontoauszug alone, at its price.' },
		logo: { type: 'boolean', description: 'Optional: the chain\'s mark, small, beside the title.' },
		reference: { type: 'object', description: 'Only for a chain whose asset has no published rate (doichain: DOI): the payer\'s own euro value per unit, e.g. { "DOI": { "eur": "0.05", "from": "2026-01-01" } }. Printed as the payer\'s reference value, not an exchange rate. Without it: 0.04 EUR per DOI for the whole period, printed as the default (eigenbeleg-agent).' },
		tokens: { type: 'array', maxItems: 50, items: { type: 'string', pattern: '^(0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$' }, description: 'Optional, only for solana (the mint, base58) and for ethereum and base (0x…): contracts of ERC-20 or SPL tokens not in the chain\'s list (GET /blocks) to put on the Kontoauszug although the address only received them. A token the address sent on is on it anyway, in a section of its own named by its contract; one only received (often an airdrop or spam) only when named here. Such a token is valued by its contract (CoinGecko, else its Uniswap pool at the booking\'s block) or not at all; a token calling itself like a listed one (USDC, ETH, …) never. On solana such a token is named by its mint and has no value.' },
		chart: { type: 'boolean', description: 'Optional, default true: the diagram above a statement\'s bookings (the balance over the period, or the consumption per day). false leaves it out.' },
		issuerLogo: { type: 'string', contentEncoding: 'base64', maxLength: 699052, description: 'Optional: the payer\'s own logo, drawn top right in the head of every Eigenbeleg (a Kontoauszug carries none). A PNG or JPEG file as plain base64 text: at most 512 kB and 2048 pixels a side, at most 6 times as wide as high and twice as high as wide. Never logged; used for this response only, except by a subscription with Eigenbelege, which keeps it encrypted with its other details until its end (one of statements alone keeps none). The preview checks it and draws nothing.' },
		issuerLogoId: { type: 'string', pattern: '^[0-9a-f]{64}$', description: 'Optional, instead of issuerLogo, where the instance keeps a preview\'s picture: the id POST /eigenbeleg/preview answered with for a picture sent there. Valid for 24 hours; then the picture is deleted.' },
		email: { type: 'string', maxLength: 254, description: 'Optional, where the instance offers mail: the files also to this address, used for that one mail.' },
		currency: { type: 'string', enum: [...CURRENCIES], description: 'Optional, default EUR: the currency of the documents (ISO 4217; GET /blocks lists them as currencies). Another than EUR is the euro rate of the payment\'s day times that currency\'s official rate of the day (ECB euro reference rate, USD too; RUB: Bank of Russia; a reference value in EUR, DOI, times the same leg), both named on every position. The value fields keep their names (eur, totalEur) and hold the value in this currency.' },
		documentLanguage: { type: 'string', enum: ['de', 'en'], description: 'Optional, default de: the language of the documents – German for German bookkeeping, or English throughout (Self-Issued Receipt, Account Statement, Usage Statement).' },
		language: { type: 'string', enum: ['de', 'en'], description: 'Optional, default en: the language of the mail. The documents\' language is documentLanguage.' },
		control: {
			type: 'object',
			description: `Optional, for a Kontoauszug on ${CONTROL_CHAINS.join(', ')}: per address, a proof that the requester controls the account (#145). The challenges are what POST /eigenbeleg/challenge answers for this same body; each challenge's message is signed with the account's key (EIP-191 on EVM, NEP-413 with a full-access key on NEAR, hedera_signMessage on Hedera, BIP-322 or BIP-137 on Bitcoin) and holds for ten minutes. Checked before the 402: a proof that fails is a 400 with a code control-…, and costs nothing. The statement then says when and how control was shown, with the public key and a QR code of the challenge and signature to check it again; without a proof it says that control was not shown. Control of a key is shown, not who owns the account in law. Used for this response only, never stored or logged. Not in the preview, not in a subscription.`,
			additionalProperties: {
				type: 'object',
				properties: {
					message: { type: 'string', maxLength: 1000, description: 'The challenge\'s message, unchanged, as signed.' },
					signature: { type: 'string', maxLength: 600, description: 'The wallet\'s signature as it returns it: 0x hex (EVM), base64 (NEAR, Bitcoin), the signatureMap (base64) or 64 bytes as hex (Hedera).' },
					publicKey: { type: 'string', maxLength: 200, description: 'NEAR only: the key the wallet names, ed25519:…' }
				},
				required: ['message', 'signature']
			}
		}
	},
	required: ['chain', 'addresses', 'period', 'payer']
});

/** A body that passes the check: made-up payer, a public account's addresses. */
export const REQUEST_EXAMPLE = /** @type {const} */ ({
	chain: 'near',
	network: 'mainnet',
	addresses: ['wolkenfabrik.near'],
	period: { month: '2026-10' },
	format: 'json',
	// Fees, rewards, deposits and swaps need no Eigenbeleg (#116): the statement documents them.
	document: 'kontoauszug',
	payer: { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1, 12345 Beispielstadt' }
});

/**
 * What `format: json` answers with for the example's Kontoauszug, in outline: the statements, their PDFs as base64,
 * the CSV as text. Asked for Eigenbelege, `eigenbelege` names their numbers and `pdf` carries them.
 */
export const RESPONSE_EXAMPLE = /** @type {const} */ ({
	number: 'EB-2026-001',
	kontoauszuege: [{ number: 'KA-2026-10-01', account: 'wolkenfabrik.near', control: { shown: false } }],
	kontoauszuegePdf: [{ account: 'wolkenfabrik.near', number: 'KA-2026-10-01', pdf: '<base64 of the PDF/A-2b>' }],
	csv: 'Belegnummer;…'
});

/**
 * The price of one request as x402scan's discovery reads it (`x-payment-info.price`): in USD, fixed where every
 * network and document costs the same, otherwise from the cheapest (eigenbelege) to the dearest (beide).
 * @param {{ price: string, prices?: { eigenbelege: string, kontoauszug: string, beide: string } }[]} accepts
 * @returns {{ mode: 'fixed', currency: 'USD', amount: string } | { mode: 'dynamic', currency: 'USD', min: string, max: string }}
 */
export function priceRange(accepts) {
	const all = accepts.flatMap((a) => (a.prices ? [a.prices.eigenbelege, a.prices.kontoauszug, a.prices.beide] : [a.price])).map((p) => p.replace(/^\$/, ''));
	const sorted = [...new Set(all)].sort((x, y) => Number(x) - Number(y));
	const min = sorted[0];
	const max = sorted[sorted.length - 1];
	return min === max ? { mode: 'fixed', currency: 'USD', amount: min } : { mode: 'dynamic', currency: 'USD', min, max };
}

/**
 * The route's `extensions` for the 402: x402's discovery declaration.
 * `@x402/extensions` comes with `@x402/express`.
 */
export async function discoveryExtensions() {
	const { declareDiscoveryExtension } = await import('@x402/extensions/bazaar');
	return declareDiscoveryExtension({ input: REQUEST_EXAMPLE, inputSchema: REQUEST_SCHEMA, bodyType: 'json', output: { example: RESPONSE_EXAMPLE } });
}

/**
 * The API as OpenAPI 3.1.
 *
 * @param {object} o
 * @param {string} o.base the public origin, '' when unknown
 * @param {Record<string, unknown>} o.payment the paywall's info (GET /)
 * @param {string[]} o.chains what this instance serves
 * @param {string} o.terms where the terms of business are
 * @param {string} o.source the source code
 * @param {boolean} [o.subscriptions]
 * @param {boolean} [o.invoices] whether this instance issues an invoice for every request paid with x402 (#124)
 * @param {import('./build.js').Build} [o.build] which build this is; its version is the document's
 */
export function openapi({ base, payment, chains, terms, source, subscriptions = false, invoices = false, build = { version: '', commit: '', date: '' } }) {
	// The invoice of a settled payment: in the answer's headers, and in the JSON and the ZIP (app.js, invoiced).
	const invoiceHeaders = {
		'X-Eigenbeleg-Invoice': { schema: { type: 'string' }, description: 'The number of the invoice issued for this payment, e.g. EBA-2026-000001.' },
		'X-Eigenbeleg-Invoice-Url': { schema: { type: 'string', format: 'uri' }, description: 'Where the invoice is fetched again, free: GET /invoice/{transaction}?key=… . Shown once; keep it.' }
	};
	/** @typedef {{ eigenbelege: string, kontoauszug: string, beide: string }} PerDocument */
	const accepts = /** @type {{ network: string, name: string, asset: string, price: string, prices?: PerDocument, payTo: string }[]} */ (payment.accepts ?? []);
	const paid = payment.mode === 'x402';
	const coins = /** @type {{ name: string, asset: string, price: string, prices?: PerDocument, wait: string }[]} */ (payment.coins ?? []);
	// The price follows the body's document: eigenbelege (the default), kontoauszug, or beide (the sum).
	const perDoc = (/** @type {{ price: string, prices?: PerDocument }} */ a) => (a.prices ? byDocument(a.prices) : a.price);
	const coined = coins.map((c) => ` Also ${perDoc(c)} on ${c.name} (scheme onchain): the answer is 202 until the payment's block, ${c.wait}; see /llms.txt.`).join('');
	const priced = accepts.map((a) => `${perDoc(a)} in ${a.asset} on ${a.name} (${a.network})`).join('; ');
	const body = { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Request' }, example: REQUEST_EXAMPLE } } };
	const error = { description: 'The body did not pass the check; nothing was charged.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };
	const none = {
		description: 'No Eigenbeleg to deliver; nothing was charged. code no-eigenbeleg-needed: no kind of the request goes on an Eigenbeleg (before the 402); no-eigenbeleg-in-period: none of the kinds asked for in the period, or on near, ethereum and base no payment to a contract that brought nothing back (before settlement). Ask for document kontoauszug, or name kinds in includeKinds.',
		content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } }
	};
	const pay = {
		description: `Payment required (x402 v2, scheme exact): ${priced || 'see GET /'}. The PAYMENT-REQUIRED header carries the requirements as base64 JSON; send the same request again with PAYMENT-SIGNATURE.${coined}`,
		headers: { 'PAYMENT-REQUIRED': { schema: { type: 'string' }, description: 'base64 JSON: x402Version, resource, accepts, extensions' } }
	};
	return {
		openapi: '3.1.0',
		info: {
			title: 'Eigenbeleg API',
			version: build.version || '0.0.0',
			...(build.commit ? { 'x-commit': build.commit, 'x-built': build.date } : {}),
			summary: 'Eigenbelege and Kontoauszüge for the payments of own blockchain addresses, paid per request with x402.',
			description:
				'Account statements (Kontoauszüge) and self-issued receipts (Eigenbelege: proofs of payment, never invoices) for a person\'s own blockchain addresses, as PDF/A-2b and CSV with the EUR rate of each payment\'s day. An Eigenbeleg is made only where value was consumed and nobody invoices; network fees, rewards, own transfers, swaps and deposits are documented by the Kontoauszug. The paid routes sell to businesses only (§ 14 BGB) under the terms of business. People use the web UI at /ui/ instead, free, in their browser.',
			termsOfService: `${base}${terms}`,
			contact: { name: 'Le Space UG (haftungsbeschränkt)', email: 'eigenbeleg@le-space.de', url: 'https://le-space.de' },
			license: { name: 'AGPL-3.0-or-later', identifier: 'AGPL-3.0-or-later' }
		},
		externalDocs: { description: 'Source and README', url: source },
		...(base ? { servers: [{ url: base }] } : {}),
		paths: {
			'/eigenbeleg/preview': {
				post: {
					operationId: 'preview',
					summary: 'Free: counts and totals for the same body without `payer`; no files. Check here first.',
					requestBody: body,
					responses: { 200: { description: 'What the paid request would deliver, in numbers.', content: { 'application/json': { schema: { type: 'object' } } } }, 400: error, 422: none }
				}
			},
			'/eigenbeleg/challenge': {
				post: {
					operationId: 'challenge',
					summary: `Free: for the body of a Kontoauszug to be paid, per address a challenge to sign with the account's key, for \`control\` (${CONTROL_CHAINS.join(', ')}). Holds ten minutes; nothing is stored.`,
					requestBody: body,
					responses: {
						200: {
							description: 'Per address: account, standard, message (the text to sign, unchanged), expiresAt, how (what the wallet is asked), and on NEAR nep413 { recipient, nonce (hex), nonceBase64 }.',
							content: { 'application/json': { schema: { type: 'object', properties: { challenges: { type: 'array', items: { type: 'object' } }, next: { type: 'string' } } } } }
						},
						400: error
					}
				}
			},
			'/eigenbeleg': {
				post: {
					operationId: 'eigenbeleg',
					summary: 'The documents for the period, paid per request.',
					...(paid ? { 'x-payment-info': { protocols: ['x402'], ...(accepts.length ? { price: priceRange(accepts) } : {}), protocol: 'x402', version: 2, scheme: 'exact', accepts: accepts.map((a) => ({ network: a.network, asset: a.asset, price: a.price, payTo: a.payTo })) } } : {}),
					requestBody: body,
					responses: {
						200: {
							description: `The files. PAYMENT-RESPONSE names the settled transaction.${invoices ? ' With them the invoice of the payment, an e-invoice (ZUGFeRD / Factur-X: PDF/A-3b with the EN 16931 XML embedded): the field `invoice` of a JSON answer (number, date, net, vat, gross, pdf as base64, url, key), the file <number>.pdf of a ZIP, and for every format the headers below.' : ''}`,
							...(invoices ? { headers: invoiceHeaders } : {}),
							content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } }, 'text/csv': { schema: { type: 'string' } }, 'application/zip': { schema: { type: 'string', format: 'binary' } }, 'application/json': { schema: { type: 'object' }, example: RESPONSE_EXAMPLE } }
						},
						400: error,
						...(paid ? { 402: pay } : {}),
						422: none,
						502: { description: 'The chain or the rates could not be read, or (code control-lookup-failed) the key behind a proof of control could not be looked up; nothing was charged.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } }
					}
				}
			},
			...(subscriptions
				? {
						'/eigenbeleg/subscribe': {
							post: {
								operationId: 'subscribe',
								summary: 'A subscription: monthly Kontoauszüge by mail, paid once. The same body with `email` and without `period`.',
								requestBody: { required: true, content: { 'application/json': { schema: { type: 'object' } } } },
								responses: { 200: { description: `The subscription and its cancel link${invoices ? ', and the invoice of the payment in the field `invoice`' : ''}.`, ...(invoices ? { headers: invoiceHeaders } : {}), content: { 'application/json': { schema: { type: 'object' } } } }, 400: error, ...(paid ? { 402: pay } : {}), 422: none }
							}
						}
					}
				: {}),
			...(invoices
				? {
						'/invoice/{transaction}': {
							get: {
								operationId: 'invoice',
								summary: 'The invoice of a paid request again: free, without a payment, for whoever holds the key the paid answer carried.',
								parameters: [
									{ name: 'transaction', in: 'path', required: true, schema: { type: 'string' }, description: 'The payment\'s transaction hash (PAYMENT-RESPONSE), URL-encoded. Public, so it opens nothing alone.' },
									{ name: 'key', in: 'query', required: true, schema: { type: 'string' }, description: 'The retrieval key of the paid answer (`invoice.key`, or in X-Eigenbeleg-Invoice-Url).' },
									{ name: 'format', in: 'query', required: false, schema: { type: 'string', enum: ['pdf', 'xml'] }, description: 'pdf (default): the Factur-X PDF/A-3b; xml: the EN 16931 XML it embeds.' }
								],
								responses: {
									200: { description: 'The invoice as issued, byte for byte.', content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } }, 'application/xml': { schema: { type: 'string' } } } },
									404: { description: 'No such invoice: an unknown transaction and a wrong or missing key answer alike.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
									429: { description: 'Too many tries from this IP; Retry-After says when.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } }
								}
							}
						}
					}
				: {}),
			'/blocks': { get: { operationId: 'blocks', summary: 'The chains this instance serves, with their networks, assets and kinds, and the currencies a document can be in.', responses: { 200: { description: 'The building blocks.', content: { 'application/json': { schema: { type: 'object' } } } } } } },
			'/llms.txt': { get: { operationId: 'llms', summary: 'The same, as plain text for agents.', responses: { 200: { description: 'Plain text.', content: { 'text/plain': { schema: { type: 'string' } } } } } } }
		},
		components: {
			schemas: {
				Request: { ...REQUEST_SCHEMA, properties: { ...REQUEST_SCHEMA.properties, chain: { ...REQUEST_SCHEMA.properties.chain, enum: chains } } },
				Error: { type: 'object', properties: { error: { type: 'string' }, code: { type: 'string', enum: ['no-eigenbeleg-needed', 'no-eigenbeleg-in-period', 'control-challenge-invalid', 'control-challenge-expired', 'control-signature-invalid', 'control-key-not-of-account', 'control-key-unsupported', 'control-address-unsupported', 'control-lookup-failed'] } }, required: ['error'] }
			}
		}
	};
}
