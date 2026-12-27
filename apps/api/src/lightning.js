// SPDX-License-Identifier: AGPL-3.0-or-later
// Payment in Bitcoin over Lightning: x402 `exact` on `lnbtc`, with this server
// as its own facilitator. Built, and switched off: only with LN_INVOICE_URL,
// LN_INVOICE_PASSWORD and LN_PAYTO, and never in a production build
// (release.js, checkLightning).
//
// Spec: specs/schemes/exact/scheme_exact_lnbtc.md of
// github.com/x402-foundation/x402 at commit
// 6fe0d4bfd104e8c61ae0b6aeaefe9da506d502ff (the checks themselves are in
// @eigenbeleg/ln-pay). The official SDK, @x402/lnbtc, was an open pull request
// when this was written (x402-foundation/x402#3688); once it is published,
// this file's scheme objects are what it replaces.
//
//   1. POST /eigenbeleg → 402. Beside the USDC offers, its accepts carry one
//      for `lnbtc`: the amount in millisatoshis, payTo (the node's public
//      key), and in `extra` a fresh BOLT11 invoice whose description hash is
//      the request hash: SHA-256 over the method, the URL, a hash of the body
//      bytes and the bound headers (JCS, profile http:1).
//   2. The client pays the invoice and sends the same request, byte for byte,
//      with PAYMENT-SIGNATURE: the accepted offer and payload { preimage }.
//   3. This server computes the request hash again from the request that will
//      run, checks the invoice (signed by the node, this amount, this request)
//      and SHA-256(preimage) == payment hash, records the payment hash, and
//      only then makes the documents. No node is asked for any of it.
//
// The node is elsewhere: this server holds a credential that can create
// invoices and nothing else (@eigenbeleg/ln-pay, phoenixd.js). The price is
// the published USD price at the BTC/USD rate of the moment (btc-quote.js).
// Without a rate, or while the node cannot create an invoice, the offer is
// left out of the 402; the USDC offers stand as they are.
//
// Where this departs from the spec, on purpose (the Lightning plan, section 2.7; draft pull request #196):
// on Lightning the money has moved before the request runs. So a payment is
// recorded when its proof is first seen, and marked delivered only after an
// answer below 300. Until then, and for 7 days, the same proof is taken again
// for the same request: a read that failed can be repeated. After a delivery,
// or for anything else, a second use is `duplicate_settlement`, as the spec
// says. This is safe because the facilitator is this server itself.
//
// What is kept, in PAYMENTS_DIR/lnbtc, one small file per payment: the payment
// hash, the request hash, the amount, its EUR value with the rate's source,
// and when it was seen and delivered. No preimage, no invoice, no body, no
// payer (Lightning names none). The preimage is in no log and no answer.

import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { ASSET, NETWORKS, PAYMENT_FLOW, PAY_TO, PROFILE, SCHEME, SKEW_SECONDS, TRANSFER_METHOD, checkProof, consumptionKey, decodeInvoice, httpBinding, invoiceProblem } from '@eigenbeleg/ln-pay';

import { satsFor } from './btc-quote.js';
import { redact } from './redact.js';

/** A payment stays redeemable for its request this long after its proof was first seen. */
export const REDEEM_SECONDS = 7 * 86_400;
/** The headers that are part of the request a payment is for (http:1), sorted. */
export const BOUND_HEADERS = Object.freeze(['content-encoding', 'content-type']);
/** After the node failed to answer, it is not asked again this long. */
export const NODE_RETRY_SECONDS = 15;
/** The same proof, while its request is still running. */
export const IN_USE = 'this payment is being redeemed by another request right now; send the request again in a moment';

/**
 * @typedef {object} LightningRecord
 * @property {1} v
 * @property {string} network CAIP-2
 * @property {string} paymentHash 64 hex
 * @property {string} request the request hash the invoice commits to
 * @property {string} msat the invoice's amount
 * @property {{ amount: string, rate: string, source: string, date: string } | null} eur its value in EUR at the day's rate, where there was one
 * @property {string} seenAt ISO instant the proof was first seen
 * @property {string | null} deliveredAt ISO instant of the delivery
 *
 * @typedef {object} LightningStore the replay store: survives a restart, and its `claim` is atomic
 * @property {(key: string) => Promise<LightningRecord | null>} get
 * @property {(key: string, record: LightningRecord) => Promise<boolean>} claim stores a new record; false where the key is taken
 * @property {(key: string, record: LightningRecord) => Promise<void>} put
 */

/** For tests: gone with the process, so not for a server that takes money. @returns {LightningStore} */
export function memoryLightningStore() {
	/** @type {Map<string, LightningRecord>} */
	const records = new Map();
	return {
		get: async (key) => records.get(key) ?? null,
		claim: async (key, record) => (records.has(key) ? false : (records.set(key, record), true)),
		put: async (key, record) => void records.set(key, record)
	};
}

const KEY = /^lnbtc:([0-9a-f]{32}):([0-9a-f]{64})$/;

/**
 * One file per payment, `<network reference>-<payment hash>.json`. Nothing in it is secret or personal.
 *
 * @param {{ dir: string }} o
 * @returns {LightningStore}
 */
export function createLightningStore({ dir }) {
	const file = (/** @type {string} */ key) => {
		const m = KEY.exec(key);
		if (!m) throw new Error('not a Lightning payment');
		return join(dir, `${m[1]}-${m[2]}.json`);
	};
	return {
		async get(key) {
			try {
				return JSON.parse(await readFile(file(key), 'utf8'));
			} catch (e) {
				if (/** @type {any} */ (e)?.code === 'ENOENT') return null;
				throw e;
			}
		},
		async claim(key, record) {
			await mkdir(dir, { recursive: true });
			try {
				// `wx`: fails where the file exists, so of two requests with one proof only one records it.
				await writeFile(file(key), JSON.stringify(record), { mode: 0o600, flag: 'wx' });
				return true;
			} catch (e) {
				if (/** @type {any} */ (e)?.code === 'EEXIST') return false;
				throw e;
			}
		},
		async put(key, record) {
			await mkdir(dir, { recursive: true });
			const tmp = `${file(key)}.${randomBytes(4).toString('hex')}.tmp`;
			await writeFile(tmp, JSON.stringify(record), { mode: 0o600 });
			await rename(tmp, file(key));
		}
	};
}

/** `https://host[:port]` of a URL, or '' @param {string | undefined} url */
const originOf = (url) => {
	try {
		const u = new URL(String(url));
		return /^https?:$/.test(u.protocol) ? u.origin : '';
	} catch {
		return '';
	}
};

/**
 * @param {object} o
 * @param {import('@eigenbeleg/ln-pay/phoenixd').Receiver} o.receiver the node: creates invoices, names its public key
 * @param {string} o.payTo LN_PAYTO: the node's public key, 66 hex; every invoice must be signed by it
 * @param {'mainnet' | 'testnet'} [o.network]
 * @param {LightningStore} o.store
 * @param {{ rate: () => Promise<{ usdPerBtc: string, at: string, source: string } | null> }} o.quote the live BTC/USD rate (btc-quote.js)
 * @param {(date: string) => Promise<{ rate: string, source: string } | null>} [o.eurRate] the day's EUR rate of BTC (@le-space/rates), for the record
 * @param {string} o.publicUrl PUBLIC_URL: this instance's public origin; a request under another origin gets no Lightning offer
 * @param {(req: import('express').Request) => string | null} o.usdFor the USD price of a request ("$0.005"), null where it is no paid route
 * @param {number} [o.timeoutSeconds] how long an invoice holds; the 402's maxTimeoutSeconds
 * @param {number} [o.perMinute] invoices asked of the node per minute at most
 * @param {number} [o.perIpPerMinute] … and per IP
 * @param {() => Date} [o.now]
 * @param {(line: string) => void} [o.log]
 */
export function createLightning({ receiver, payTo, network = 'mainnet', store, quote, eurRate, publicUrl, usdFor, timeoutSeconds = 300, perMinute = 120, perIpPerMinute = 20, now = () => new Date(), log = (l) => console.log(l) }) {
	if (!PAY_TO.test(payTo ?? '')) throw new Error('LN_PAYTO must be the Lightning node\'s public key: 66 lowercase hex characters, starting with 02 or 03');
	const net = NETWORKS[network];
	if (!net) throw new Error('LN_NETWORK: mainnet or testnet');
	const origin = originOf(publicUrl);
	if (!origin) throw new Error('Lightning needs PUBLIC_URL: an invoice is tied to the request\'s public URL, which must be this instance\'s own');
	if (!Number.isSafeInteger(timeoutSeconds) || timeoutSeconds < 1) throw new Error('PAY_TIMEOUT_SECONDS: a number of seconds');
	const seconds = () => Math.floor(now().getTime() / 1000);
	// Whatever an error names, no configured secret leaves in a log line (redact.js).
	const say = (/** @type {string} */ what) => log(`${new Date().toISOString()} lightning: ${redact(what)}`);

	/** Whether the node at LN_INVOICE_URL is the one LN_PAYTO names: 'unknown' until it answered. @type {'yes' | 'no' | 'unknown'} */
	let node = 'unknown';
	let downUntil = -Infinity;
	const down = () => {
		downUntil = now().getTime() + NODE_RETRY_SECONDS * 1000;
	};

	/** Reads the node's public key once and holds it against LN_PAYTO. A node that is another's never gets an offer. */
	async function sameNode() {
		if (node !== 'unknown') return node === 'yes';
		let id;
		try {
			id = await receiver.nodeId();
		} catch (e) {
			down();
			say(`the node cannot be asked for its public key; no Lightning offer for now (${String(/** @type {Error} */ (e)?.message ?? e).slice(0, 120)})`);
			return false;
		}
		node = id === payTo ? 'yes' : 'no';
		if (node === 'no') say('LN_PAYTO is not the public key of the node at LN_INVOICE_URL; no Lightning offer until this is corrected and the server restarted');
		return node === 'yes';
	}

	/** Invoices asked per minute, in all and per IP: a fresh invoice costs the node something. @type {Map<string, { n: number, since: number }>} */
	const issued = new Map();
	const mayIssue = (/** @type {string} */ ip) => {
		const t = Date.now();
		for (const [k, w] of issued) if (t - w.since > 60_000) issued.delete(k);
		const count = (/** @type {string} */ k) => {
			const w = issued.get(k) ?? { n: 0, since: t };
			w.n += 1;
			issued.set(k, w);
			return w.n;
		};
		return count('*') <= perMinute && count(`ip:${ip}`) <= perIpPerMinute;
	};

	/**
	 * The request hash of a request as it came: method, public URL, body bytes, bound headers.
	 * Null where it cannot be tied to a payment (another origin, a compressed body, a header outside ASCII).
	 * @param {import('express').Request} req
	 */
	function requestHashOf(req) {
		// As the x402 middleware names the resource (its adapter's getUrl), so the 402's resource.url is the bound URL.
		const url = `${req.protocol}://${req.headers.host}${req.originalUrl}`;
		if (originOf(url) !== origin) return null;
		// The hash is over the bytes as sent; of a compressed body this server sees only the decoded ones.
		const encoding = String(req.get('content-encoding') ?? '').trim().toLowerCase();
		if (encoding && encoding !== 'identity') return null;
		const raw = /** @type {any} */ (req).rawBody;
		// A body the parser did not read (another content type than JSON) is one whose bytes are not in hand.
		const sent = Number(req.headers['content-length'] ?? 0) > 0 || req.headers['transfer-encoding'] !== undefined;
		if (sent && !(raw instanceof Uint8Array)) return null;
		try {
			return httpBinding({ method: req.method, url, body: raw instanceof Uint8Array ? raw : new Uint8Array(), headers: /** @type {any} */ (req.headers), bound: [...BOUND_HEADERS] }).requestHash;
		} catch {
			return null;
		}
	}

	/** @param {string} msat @param {string} requestHash @param {string} invoice */
	const requirementsFor = (msat, requestHash, invoice) => ({
		scheme: SCHEME,
		network: net.caip2,
		amount: msat,
		asset: ASSET,
		payTo,
		maxTimeoutSeconds: timeoutSeconds,
		extra: extraFor(requestHash, invoice)
	});
	/** @param {string} requestHash @param {string} invoice */
	const extraFor = (requestHash, invoice) => ({ assetTransferMethod: TRANSFER_METHOD, paymentFlow: PAYMENT_FLOW, requestHash, requestBindingProfile: PROFILE, requestBindingParams: { headers: [...BOUND_HEADERS] }, invoice });

	/** The EUR value of a payment at the day's rate, for the books; null where there is no rate now. @param {string} msat */
	async function eurOf(msat) {
		if (!eurRate) return null;
		const date = now().toISOString().slice(0, 10);
		try {
			const r = await Promise.race([eurRate(date), new Promise((resolve) => setTimeout(() => resolve(null), 2000).unref())]);
			const rate = /** @type {any} */ (r)?.rate;
			if (!/^\d+(\.\d+)?$/.test(String(rate)) || !(Number(rate) > 0)) return null;
			return { amount: ((Number(msat) / 1e11) * Number(rate)).toFixed(6), rate: String(rate), source: String(/** @type {any} */ (r).source ?? ''), date };
		} catch {
			return null;
		}
	}

	/**
	 * A paid proof against this server's own requirements: every check of the spec, then the replay
	 * store. A proof seen for the first time is recorded; one recorded before is taken again for its
	 * request until it was delivered, for REDEEM_SECONDS.
	 *
	 * @param {any} payment the client's payment: { accepted, payload }
	 * @param {any} requirements this server's, computed from the request that will run
	 * @returns {Promise<{ ok: true, key: string, record: LightningRecord } | { ok: false, reason: string }>}
	 */
	async function redeem(payment, requirements) {
		const t = seconds();
		const proof = checkProof({ requirements, accepted: payment?.accepted, payload: payment?.payload, now: t, expiry: false });
		if (!proof.ok) return proof;
		const key = consumptionKey(net.caip2, proof.paymentHash);
		let record = await store.get(key);
		if (!record) {
			// Seen for the first time: paid in time, or not at all.
			if (t > proof.invoiceEnd + SKEW_SECONDS) return { ok: false, reason: 'invalid_exact_lnbtc_invoice_expired' };
			const fresh = /** @type {LightningRecord} */ ({ v: 1, network: net.caip2, paymentHash: proof.paymentHash, request: requirements.extra.requestHash, msat: proof.msat, eur: await eurOf(proof.msat), seenAt: now().toISOString(), deliveredAt: null });
			record = (await store.claim(key, fresh)) ? fresh : await store.get(key);
		}
		if (!record || record.request !== requirements.extra.requestHash || record.deliveredAt || now().getTime() - Date.parse(record.seenAt) > REDEEM_SECONDS * 1000) return { ok: false, reason: 'duplicate_settlement' };
		return { ok: true, key, record };
	}

	/**
	 * A fresh invoice for a request, checked as the spec asks before it goes into a 402. Null where
	 * there is no rate, the node does not answer, or what it gave is not what was asked for.
	 * @param {string} usd @param {string} requestHash @param {string} ip
	 */
	async function challenge(usd, requestHash, ip) {
		if (node === 'no' || now().getTime() < downUntil) return null;
		const rate = await quote.rate();
		if (!rate) return null;
		const sats = satsFor(usd, rate.usdPerBtc);
		if (!(await sameNode())) return null;
		if (!mayIssue(ip)) return null;
		let made;
		try {
			made = await receiver.createInvoice({ sats, descriptionHash: requestHash, expirySeconds: timeoutSeconds });
		} catch (e) {
			down();
			say(`the node created no invoice; no Lightning offer for now (${String(/** @type {Error} */ (e)?.message ?? e).slice(0, 120)})`);
			return null;
		}
		const msat = (sats * 1000n).toString();
		let problem;
		try {
			const invoice = decodeInvoice(made.bolt11);
			problem = invoice.paymentHash !== made.paymentHash ? 'payment_hash' : invoiceProblem({ invoice, network: net.caip2, amount: msat, requestHash, payTo, maxTimeoutSeconds: timeoutSeconds, now: seconds() });
		} catch {
			problem = 'invalid_exact_lnbtc_invoice_decode_failed';
		}
		if (problem) {
			down();
			say(`the node's invoice is not what was asked for (${problem}); no Lightning offer for now`);
			return null;
		}
		return { amount: msat, extra: extraFor(requestHash, made.bolt11) };
	}

	/** What the step found for a request: the offer its 402 carries, or the paid proof it lets through. @type {WeakMap<object, { offer: { amount: string, extra: Record<string, unknown> } | null }>} */
	const states = new WeakMap();
	/** Proofs whose request is running: a second request with the same proof waits. @type {Map<string, object>} */
	const running = new Map();

	/** The payment header's content, where it pays on this network. @param {import('express').Request} req */
	function paymentOf(req) {
		const header = req.get('payment-signature') ?? req.get('x-payment');
		if (!header) return null;
		try {
			const p = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
			return p?.accepted?.scheme === SCHEME && p?.accepted?.network === net.caip2 ? p : null;
		} catch {
			return null;
		}
	}

	/**
	 * In front of the x402 middleware, and of the work: once per request. A request that pays on
	 * Lightning is checked and its payment recorded here, before anything is read, so a failed read
	 * leaves a payment that can be redeemed. Any other request gets its offer made, where one can be.
	 *
	 * @type {import('express').RequestHandler}
	 */
	const step = async (req, res, next) => {
		if (states.has(req)) return next();
		/** @type {{ offer: { amount: string, extra: Record<string, unknown> } | null }} */
		const state = { offer: null };
		states.set(req, state);
		try {
			// A GET that only asks the price stands for another request than the one it is: no invoice for it.
			const usd = res.locals?.priceOnly ? null : usdFor(req);
			const requestHash = usd ? requestHashOf(req) : null;
			if (!usd || !requestHash) return next();
			const payment = paymentOf(req);
			// A payment on another network is that network's to judge; the node is not asked for an invoice nobody wants.
			if (!payment && (req.get('payment-signature') || req.get('x-payment'))) return next();
			if (payment) {
				// The amount is the one the accepted invoice was written for: the node signs only what this
				// server asked of it, for this very request, so the rate of that moment holds, not today's.
				let msat = null;
				try {
					msat = decodeInvoice(payment.accepted?.extra?.invoice).msat;
				} catch {
					// not an invoice: refused below, by the facilitator, with its reason
				}
				if (msat !== null) {
					const requirements = requirementsFor(msat.toString(), requestHash, String(payment.accepted.extra.invoice));
					const paid = await redeem(payment, requirements);
					if (paid.ok) {
						if (running.has(paid.key)) {
							res.setHeader('Retry-After', '5');
							res.status(409).json({ error: `exact_lnbtc_payment_in_use: ${IN_USE}` });
							return;
						}
						running.set(paid.key, req);
						res.on('close', () => {
							running.delete(paid.key);
							// Delivered: an answer that went out whole, below 300. Anything else leaves the payment redeemable.
							if (!res.writableFinished || res.statusCode >= 300) return;
							store.put(paid.key, { ...paid.record, deliveredAt: now().toISOString() }).catch((e) => say(`a delivered payment could not be marked (${paid.record.paymentHash}): ${String(e?.message ?? e).slice(0, 120)}`));
						});
						// The transfer method may be left out (it defaults to bolt11): the requirements say it as the client did,
						// so the middleware finds them in what the client echoes.
						const { assetTransferMethod, ...rest } = requirements.extra;
						state.offer = { amount: requirements.amount, extra: payment.accepted.extra.assetTransferMethod === undefined ? rest : { assetTransferMethod, ...rest } };
						// Paid already: whatever the period holds is delivered, also an empty Eigenbeleg (app.js, emptyEigenbeleg).
						res.locals.paidOnchain = true;
						return next();
					}
				}
			}
			state.offer = await challenge(usd, requestHash, req.ip ?? '');
		} catch (e) {
			state.offer = null;
			say(`no offer for a request: ${String(/** @type {Error} */ (e)?.message ?? e).slice(0, 160)}`);
		}
		next();
	};

	return {
		network: net.caip2,
		step,
		/** Whether this request's 402 carries a Lightning offer (or its payment was let through). @param {object} req */
		has: (req) => Boolean(states.get(req)?.offer),
		/** For express.json's `verify`: the body bytes as they came, which the request hash is over. */
		keepBody: (/** @type {any} */ req, /** @type {unknown} */ _res, /** @type {Buffer} */ buf) => {
			req.rawBody = buf;
		},
		/**
		 * At start: is the node the one LN_PAYTO names? Throws where it is another; a node that does
		 * not answer yet only keeps Lightning out of the 402 until it does.
		 */
		async start() {
			await sameNode();
			if (node === 'no') throw new Error('LN_PAYTO is not the public key of the node at LN_INVOICE_URL');
			return node === 'yes';
		},
		/** The offer in a route's accepts; amount and invoice are this request's (the step made them). */
		accept: {
			scheme: SCHEME,
			network: net.caip2,
			payTo,
			price: (/** @type {any} */ context) => {
				const offer = states.get(context?.adapter?.req)?.offer;
				if (!offer) throw new Error('no Lightning offer was made for this request');
				return { amount: offer.amount, asset: ASSET, extra: offer.extra };
			},
			maxTimeoutSeconds: timeoutSeconds
		},
		/** What the x402 resource server needs of the scheme: the flow, and that the invoice changes per challenge. */
		serverScheme: {
			scheme: SCHEME,
			defaultAssetTransferMethod: TRANSFER_METHOD,
			paymentFlows: { [TRANSFER_METHOD]: { supported: [PAYMENT_FLOW], default: PAYMENT_FLOW } },
			dynamicExtraFields: ['invoice'],
			getAssetDecimals: () => 11,
			/** @param {any} p */
			async parsePrice(p) {
				if (!p || typeof p !== 'object' || p.asset !== ASSET || !/^[1-9]\d*$/.test(String(p.amount))) throw new Error('the lnbtc scheme takes a price as { amount: "<millisatoshis>", asset: "BTC" }');
				return { amount: String(p.amount), asset: ASSET, extra: p.extra ?? {} };
			},
			/** @param {any} requirements */
			enhancePaymentRequirements: async (requirements) => requirements
		},
		/** The facilitator's part. The flow is `upfront`: there is no verification, the settlement is the check. */
		facilitatorScheme: {
			scheme: SCHEME,
			caipFamily: 'lnbtc:*',
			getExtra: () => undefined,
			getSigners: () => [],
			async verify() {
				return { isValid: false, invalidReason: 'invalid_exact_lnbtc_payment_flow' };
			},
			/** @param {any} payload @param {any} requirements */
			async settle(payload, requirements) {
				const paid = await redeem(payload, requirements);
				if (!paid.ok) return { success: false, errorReason: paid.reason, transaction: '', network: net.caip2 };
				// No payer: Lightning names none.
				return { success: true, transaction: paid.record.paymentHash, network: net.caip2 };
			}
		}
	};
}
