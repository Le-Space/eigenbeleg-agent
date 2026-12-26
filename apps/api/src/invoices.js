// SPDX-License-Identifier: AGPL-3.0-or-later
// An invoice for every paid request (#124): issued once the payment is settled, numbered
// consecutively, kept sealed, and free to fetch again by the payer.
//
// What is kept, and why. An invoice has to be kept by its issuer (§ 14b UStG, § 147 AO), and one that
// can be fetched again has to exist somewhere. So this is the second thing the API keeps beyond a
// request (the first: subscriptions.js). Per invoice, one file in INVOICE_DIR, encrypted with a key
// from the environment (INVOICE_KEY, AES-256-GCM, as the subscriptions are): the invoice itself
// (the PDF with its XML) and what it was made from – number, time, the buyer's name and postal
// address as the request named them, what was supplied (document, chain, network, period, the number
// of addresses; never the addresses), the payment (network, transaction, token, amount), the rate and
// the euro amounts – and a SHA-256 hash of the retrieval key. Nothing else of the request: no
// blockchain address, no e-mail address, no logo, no document. In the clear are only the invoice's
// number (the file's name) and a SHA-256 hash of the transaction hash (the name of the file that
// leads from a payment to its invoice); both say nothing about the buyer.
//
// The number. `<series>-<year>-<six digits>`, counted per year from 1. It is taken by creating the
// invoice's file, exclusively (link(2) fails where the name exists): two payments at once, a restart
// or a second instance on the same volume cannot get the same number, and a number exists only with
// its invoice, so a settlement that failed, a preview, the test route and a refused request use none.
//
// Fetching again. The transaction hash is public, so it opens nothing by itself: the answer that
// carries the invoice also carries a retrieval key (32 random bytes), of which only the hash is kept.
// Hash and key together give the stored file, byte for byte, without a payment. A wrong key and an
// unknown hash get the same refusal; there is no listing.
//
// The operator's own payments. Where the operator's own agent buys from this API (the agent on the NEAR AI
// Agent Market pays it with x402, and is paid by the market's customer there), the payment is no sale to a
// customer: the accounts named in INVOICE_OWN_PAYERS get no invoice, and nothing of their request is kept.

import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { link, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { isCountryCode } from '@le-space/einvoice';

import { buyerOf, eurAmounts, invoiceFiles, unscaled } from './invoice-document.js';

/** The series of the numbers unless INVOICE_SERIES names another: the Eigenbeleg API's. */
export const SERIES = 'EBA';
const SERIES_NAME = /^[A-Z][A-Z0-9]{1,7}$/;
/** A transaction as a payment network names it: a hash (NEAR, EVM) or Hedera's `0.0.x@seconds.nanos`. */
export const TRANSACTION = /^[A-Za-z0-9][A-Za-z0-9.@_-]{5,127}$/;
/** A retrieval key: 32 bytes as base64url. */
const KEY = /^[A-Za-z0-9_-]{43}$/;

/**
 * What a settled payment on a network was paid in: the dollar token and its decimals. Mainnet networks only;
 * a testnet payment (development, the test route) gets no invoice.
 * @type {Record<string, { asset: string, decimals: number, name: string }>}
 */
export const PAID_IN = Object.freeze({
	'near:mainnet': { asset: 'USDC', decimals: 6, name: 'NEAR' },
	'eip155:8453': { asset: 'USDC', decimals: 6, name: 'Base' },
	'eip155:1': { asset: 'USDC', decimals: 6, name: 'Ethereum' },
	'eip155:314': { asset: 'USDFC', decimals: 18, name: 'Filecoin' },
	'hedera:mainnet': { asset: 'USDC', decimals: 6, name: 'Hedera' }
});

/**
 * The seller on the invoices, from the environment: the operator's own details, as its imprint has them.
 * Nothing is made up here: what § 14 UStG asks for and is missing is a problem, named by its variable.
 *
 * @param {Record<string, string | undefined>} env
 * @returns {{ seller: import('./invoice-document.js').Seller, problems: string[] }}
 */
export function sellerFromEnv(env) {
	const v = (/** @type {string} */ k) => (env[k] ?? '').trim();
	const seller = {
		name: v('INVOICE_SELLER_NAME'),
		street: v('INVOICE_SELLER_STREET'),
		postcode: v('INVOICE_SELLER_POSTCODE'),
		city: v('INVOICE_SELLER_CITY'),
		country: v('INVOICE_SELLER_COUNTRY').toUpperCase(),
		...(v('INVOICE_SELLER_VAT_ID') ? { vatId: v('INVOICE_SELLER_VAT_ID') } : {}),
		...(v('INVOICE_SELLER_TAX_NUMBER') ? { taxNumber: v('INVOICE_SELLER_TAX_NUMBER') } : {}),
		...(v('INVOICE_SELLER_REGISTER') ? { register: v('INVOICE_SELLER_REGISTER') } : {}),
		...(v('INVOICE_SELLER_DIRECTORS') ? { directors: v('INVOICE_SELLER_DIRECTORS') } : {}),
		...(v('INVOICE_SELLER_EMAIL') ? { email: v('INVOICE_SELLER_EMAIL') } : {})
	};
	const problems = [];
	for (const [k, value] of [['INVOICE_SELLER_NAME', seller.name], ['INVOICE_SELLER_STREET', seller.street], ['INVOICE_SELLER_POSTCODE', seller.postcode], ['INVOICE_SELLER_CITY', seller.city]]) if (!value) problems.push(`${k} is missing`);
	if (!isCountryCode(seller.country)) problems.push('INVOICE_SELLER_COUNTRY: an ISO 3166-1 code such as DE');
	if (!seller.vatId && !seller.taxNumber) problems.push('INVOICE_SELLER_VAT_ID or INVOICE_SELLER_TAX_NUMBER: an invoice names one of them (§ 14 Abs. 4 Nr. 2 UStG)');
	return { seller, problems };
}

/** @param {string} s */
const sha256 = (s) => createHash('sha256').update(s).digest();

/**
 * @typedef {object} Kept what one invoice's file holds, sealed
 * @property {string} number
 * @property {string} transaction
 * @property {string} keyHash SHA-256 of the retrieval key, hex
 * @property {Record<string, unknown>} record what the invoice was made from (see the head of this file)
 * @property {string} pdf base64
 * @property {string} xml
 */

/**
 * The store: one sealed file per invoice in `dir`, named by its number, and beside it one that leads from
 * the payment's transaction to the number.
 *
 * @param {{ dir: string, key: string, series?: string }} o key: INVOICE_KEY, 16 characters or more; its SHA-256 is the AES key
 */
export function createInvoiceStore({ dir, key, series = SERIES }) {
	if (typeof key !== 'string' || key.length < 16) throw new Error('INVOICE_KEY: at least 16 characters');
	if (!SERIES_NAME.test(series)) throw new Error('INVOICE_SERIES: 2 to 8 capital letters and digits, e.g. EBA');
	const aes = sha256(key);
	/** @param {Kept} k */
	const seal = (k) => {
		const iv = randomBytes(12);
		const cipher = createCipheriv('aes-256-gcm', aes, iv);
		const data = Buffer.concat([cipher.update(JSON.stringify(k), 'utf8'), cipher.final()]);
		return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') });
	};
	/** @param {string} text @returns {Kept} */
	const open = (text) => {
		const { iv, tag, data } = JSON.parse(text);
		const decipher = createDecipheriv('aes-256-gcm', aes, Buffer.from(iv, 'base64'));
		decipher.setAuthTag(Buffer.from(tag, 'base64'));
		return JSON.parse(Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8'));
	};
	const numberOf = (/** @type {number} */ year, /** @type {number} */ n) => `${series}-${year}-${String(n).padStart(6, '0')}`;
	const refFile = (/** @type {string} */ transaction) => join(dir, `tx-${sha256(transaction).toString('hex')}.ref`);
	/** The highest number seen per year: where the next try starts. @type {Map<number, number>} */
	const last = new Map();
	/** One issue after the other in this process; the exclusive file name guards against another process. */
	let queue = Promise.resolve();

	/** @param {number} year */
	async function lastOf(year) {
		const pattern = new RegExp(`^${series}-${year}-(\\d{6})\\.json$`);
		let max = last.get(year) ?? 0;
		for (const name of await readdir(dir).catch(() => [])) {
			const m = pattern.exec(name);
			if (m) max = Math.max(max, Number(m[1]));
		}
		return max;
	}

	return {
		/**
		 * Issues one invoice: takes the next number of the year, has the invoice made for it, and keeps it. The
		 * number is taken only by the finished file: a failed `make` leaves none behind.
		 *
		 * @param {{ year: number, transaction: string, keyHash: string }} o
		 * @param {(number: string) => Promise<{ record: Record<string, unknown>, pdf: Uint8Array, xml: string }>} make
		 * @returns {Promise<{ number: string, pdf: Uint8Array, xml: string }>}
		 */
		issue({ year, transaction, keyHash }, make) {
			const run = async () => {
				await mkdir(dir, { recursive: true });
				let n = (await lastOf(year)) + 1;
				for (;;) {
					const number = numberOf(year, n);
					const made = await make(number);
					const tmp = join(dir, `${number}.${randomBytes(4).toString('hex')}.tmp`);
					await writeFile(tmp, seal({ number, transaction, keyHash, record: made.record, pdf: Buffer.from(made.pdf).toString('base64'), xml: made.xml }), { mode: 0o600 });
					try {
						await link(tmp, join(dir, `${number}.json`));
					} catch (e) {
						await rm(tmp, { force: true });
						// Another process took the number in between: the next one, and the invoice is made again for it.
						if (/** @type {any} */ (e)?.code === 'EEXIST') {
							n += 1;
							continue;
						}
						throw e;
					}
					await rm(tmp, { force: true });
					last.set(year, n);
					// From the payment to its invoice. Should the process die right here, the invoice exists and is
					// numbered, but only the operator finds it; the payer asks by mail with the transaction hash.
					const ref = `${refFile(transaction)}.${randomBytes(4).toString('hex')}.tmp`;
					await writeFile(ref, number, { mode: 0o600 });
					await rename(ref, refFile(transaction));
					return { number, pdf: made.pdf, xml: made.xml };
				}
			};
			const done = queue.then(run, run);
			queue = done.then(() => {}, () => {});
			return done;
		},
		/**
		 * The invoice of a payment, for whoever holds its retrieval key; null for an unknown transaction and for a
		 * wrong key alike.
		 *
		 * @param {string} transaction @param {string} key
		 * @returns {Promise<{ number: string, pdf: Uint8Array, xml: string } | null>}
		 */
		async get(transaction, key) {
			if (!TRANSACTION.test(String(transaction)) || !KEY.test(String(key))) return null;
			const given = sha256(key);
			try {
				const number = (await readFile(refFile(transaction), 'utf8')).trim();
				if (!new RegExp(`^${series}-\\d{4}-\\d{6}$`).test(number)) return null;
				const kept = open(await readFile(join(dir, `${number}.json`), 'utf8'));
				const hash = Buffer.from(kept.keyHash, 'hex');
				if (kept.transaction !== transaction || hash.length !== given.length || !timingSafeEqual(hash, given)) return null;
				return { number: kept.number, pdf: Buffer.from(kept.pdf, 'base64'), xml: kept.xml };
			} catch {
				return null;
			}
		},
		/** How many invoices are kept (for the start line and tests); never which. */
		async count() {
			return (await readdir(dir).catch(() => [])).filter((n) => new RegExp(`^${series}-\\d{4}-\\d{6}\\.json$`).test(n)).length;
		}
	};
}

/**
 * The invoices of this instance: priced before the payment is settled (the rate has to be there, or
 * nothing is charged), issued after it.
 *
 * @param {object} o
 * @param {ReturnType<typeof createInvoiceStore>} o.store
 * @param {import('./invoice-document.js').Seller} o.seller
 * @param {{ rateFor: (asset: string, date: string) => Promise<{ rate: string, source: string, date?: string } | null> }} o.rates euros per token on a day (@le-space/rates)
 * @param {() => Date} [o.now]
 * @param {string[]} [o.ownPayers] INVOICE_OWN_PAYERS: the operator's own paying accounts, which get no invoice
 */
export function createInvoices({ store, seller, rates, now = () => new Date(), ownPayers = [] }) {
	const own = new Set(ownPayers.map((p) => p.trim().toLowerCase()).filter(Boolean));
	/** The day's rate per token, asked once a day: a sale does not wait for the rate service twice. @type {Map<string, { rate: string, source: string, date: string }>} */
	const known = new Map();
	/** @param {string} asset @param {string} day */
	async function rateOf(asset, day) {
		// The day's rate; just after midnight UTC, before the day's rate is out, the day before's, named with its day.
		for (const date of [day, new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)]) {
			const key = `${asset}:${date}`;
			const hit = known.get(key);
			if (hit) return hit;
			const r = await rates.rateFor(asset, date);
			if (r && /^\d+(\.\d+)?$/.test(String(r.rate)) && Number(r.rate) > 0) {
				const rate = { rate: String(r.rate), source: r.source, date };
				if (known.size > 64) known.clear();
				known.set(key, rate);
				return rate;
			}
		}
		return null;
	}
	return {
		seller,
		/** Whether a settled payment's payer is one of the operator's own accounts. @param {unknown} payer */
		isOwn: (payer) => typeof payer === 'string' && own.has(payer.trim().toLowerCase()),
		/**
		 * Before the payment is settled: what the invoice will say, with the day's rate. Null where the payment is
		 * none an invoice is written for (a testnet network, an amount that is none).
		 *
		 * @param {{ network: string, amount: string, payer: { name: string, address: string }, country?: string, service: { title: string, details: string[] }, kept: Record<string, unknown>, language?: 'de' | 'en' }} o
		 *   amount: in the token's smallest unit; kept: what the record names of the service (document, chain, network, period …)
		 * @throws when no source has the token's rate: the caller answers 502 and nothing is charged
		 */
		async draft({ network, amount, payer, country, service, kept, language }) {
			const token = PAID_IN[network];
			if (!token || !/^\d+$/.test(String(amount))) return null;
			const at = now();
			const rate = await rateOf(token.asset, at.toISOString().slice(0, 10));
			if (!rate) throw new Error(`no euro rate for ${token.asset} today, so no invoice could be written`);
			return { network, token, amount: String(amount), buyer: buyerOf(payer, country), service, kept, language, rate, eur: eurAmounts(String(amount), token.decimals, rate.rate) };
		},
		/**
		 * After the settlement: the invoice with its number, kept, and the key that fetches it again.
		 *
		 * @param {NonNullable<Awaited<ReturnType<ReturnType<typeof createInvoices>['draft']>>>} draft
		 * @param {string} transaction the settled payment's
		 */
		async issue(draft, transaction) {
			if (!TRANSACTION.test(transaction)) throw new Error('the settlement names no transaction an invoice could refer to');
			const at = now();
			const issuedAt = at.toISOString();
			const key = randomBytes(32).toString('base64url');
			const paid = unscaled(BigInt(draft.amount), BigInt(draft.token.decimals));
			const payment = { network: draft.network, networkName: draft.token.name, transaction, asset: draft.token.asset, amount: paid };
			const { number, pdf, xml } = await store.issue({ year: at.getUTCFullYear(), transaction, keyHash: sha256(key).toString('hex') }, async (n) => ({
				...(await invoiceFiles({ number: n, issuedAt, seller, buyer: draft.buyer, service: draft.service, payment, rate: draft.rate, eur: draft.eur, language: draft.language })),
				record: { number: n, issuedAt, buyer: draft.buyer, service: draft.kept, payment, rate: draft.rate, eur: draft.eur }
			}));
			return { number, key, pdf, xml, date: issuedAt.slice(0, 10), eur: draft.eur };
		},
		get: store.get
	};
}
