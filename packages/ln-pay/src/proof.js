// SPDX-License-Identifier: AGPL-3.0-or-later
// The checks of x402 `exact` on `lnbtc`: of an invoice before it goes into a
// 402, and of a paid proof (the accepted requirements with their invoice, and
// the preimage) before it counts. Both are local: no node is asked.
//
// Implements specs/schemes/exact/scheme_exact_lnbtc.md of
// github.com/x402-foundation/x402 at commit
// 6fe0d4bfd104e8c61ae0b6aeaefe9da506d502ff (2026-09-23, "Specify exact
// Lightning on lnbtc", #2861): "PaymentRequirements", "Facilitator
// Validation", "Paid-but-expired Policy" and the error vocabulary. Only the
// `http:1` request binding is supported here; `mcp:1` is refused.

import { createHash, timingSafeEqual } from 'node:crypto';

import { PROFILE, isHttpParams, jcs } from './binding.js';
import { decodeInvoice } from './bolt11.js';

/** The networks of the scheme, and the BOLT11 currency each must carry. */
export const NETWORKS = Object.freeze({
	mainnet: Object.freeze({ caip2: 'lnbtc:000000000019d6689c085ae165831e93', currency: 'bc', name: 'Bitcoin Lightning' }),
	testnet: Object.freeze({ caip2: 'lnbtc:000000000933ea01ad0ee984209779ba', currency: 'tb', name: 'Bitcoin Lightning testnet' })
});
/** @param {unknown} caip2 */
export const networkOf = (caip2) => Object.values(NETWORKS).find((n) => n.caip2 === caip2) ?? null;

export const SCHEME = 'exact';
export const ASSET = 'BTC';
export const TRANSFER_METHOD = 'bolt11';
export const PAYMENT_FLOW = 'upfront';
/** The clock-skew allowance, in seconds; the spec's default. */
export const SKEW_SECONDS = 60;

const HEX64 = /^[0-9a-f]{64}$/;
const AMOUNT = /^[1-9]\d*$/;
/** A compressed secp256k1 public key, lowercase hex. */
export const PAY_TO = /^0[23][0-9a-f]{64}$/;

/** @param {unknown} n */
const positiveInteger = (n) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
/** @param {any} extra */
const methodOf = (extra) => (extra?.assetTransferMethod === undefined ? TRANSFER_METHOD : extra.assetTransferMethod);
/** @param {any} extra */
const bindingOk = (extra) => typeof extra?.requestHash === 'string' && HEX64.test(extra.requestHash) && extra.requestBindingProfile === PROFILE && isHttpParams(extra.requestBindingParams);

/**
 * The checks an invoice must pass before it is put into a 402 ("PaymentRequirements", 1 to 7), and
 * again when it comes back as the accepted invoice. Returns the reason it fails, or null.
 *
 * @param {object} c
 * @param {import('./bolt11.js').Invoice} c.invoice decoded (decodeInvoice)
 * @param {string} c.network the concrete network (CAIP-2)
 * @param {string} c.amount millisatoshis, a decimal string
 * @param {string} c.requestHash 64 hex
 * @param {string} c.payTo 66 hex
 * @param {number} c.maxTimeoutSeconds
 * @param {number} c.now seconds since 1970
 * @param {number} [c.skew]
 * @param {boolean} [c.expiry] false: the paid-but-expired window is not applied (a payment recorded before)
 * @returns {string | null}
 */
export function invoiceProblem({ invoice, network, amount, requestHash, payTo, maxTimeoutSeconds, now, skew = SKEW_SECONDS, expiry = true }) {
	if (invoice.descriptions > 0 || invoice.descriptionHashes !== 1) return 'invalid_exact_lnbtc_invoice_description';
	if (invoice.descriptionHash !== requestHash) return 'invalid_exact_lnbtc_invoice_request_mismatch';
	if (invoice.payee !== payTo) return 'invalid_exact_lnbtc_invoice_payee_mismatch';
	if (invoice.currency !== networkOf(network)?.currency) return 'invalid_exact_lnbtc_invoice_currency_mismatch';
	if (invoice.msat === null || invoice.msat.toString() !== amount) return 'invalid_exact_lnbtc_invoice_amount_mismatch';
	if (invoice.expiry !== maxTimeoutSeconds) return 'invalid_exact_lnbtc_invoice_expiry_mismatch';
	if (invoice.timestamp > now + skew) return 'invalid_exact_lnbtc_invoice_created_in_future';
	if (expiry && now > invoice.timestamp + invoice.expiry + skew) return 'invalid_exact_lnbtc_invoice_expired';
	return null;
}

/**
 * Whether a preimage opens a payment hash. Returns the reason it does not, or null.
 * @param {unknown} preimage @param {string} paymentHash 64 hex
 * @returns {string | null}
 */
export function preimageProblem(preimage, paymentHash) {
	if (preimage === undefined || preimage === null || preimage === '') return 'invalid_exact_lnbtc_preimage_missing';
	if (typeof preimage !== 'string' || !/^[0-9a-f]*$/.test(preimage)) return 'invalid_exact_lnbtc_preimage_malformed';
	if (preimage.length !== 64) return 'invalid_exact_lnbtc_preimage_length';
	const digest = createHash('sha256').update(Buffer.from(preimage, 'hex')).digest();
	return timingSafeEqual(digest, Buffer.from(paymentHash, 'hex')) ? null : 'invalid_exact_lnbtc_preimage_hash_mismatch';
}

/**
 * The facilitator's validation of a paid proof ("Facilitator Validation", 1 to 7, in that order).
 * `requirements` are the server's own, computed from the request that will run; `accepted` and
 * `payload` come from the client and are not trusted. The accepted invoice is the one that counts.
 *
 * @param {object} c
 * @param {any} c.requirements the server's requirements for this request
 * @param {any} c.accepted the requirements the client echoes
 * @param {any} c.payload the client's payload: { preimage }
 * @param {number} c.now seconds since 1970
 * @param {number} [c.skew]
 * @param {boolean} [c.expiry] false: the paid-but-expired window is not applied
 * @returns {{ ok: true, paymentHash: string, msat: string, invoiceEnd: number } | { ok: false, reason: string }}
 */
export function checkProof({ requirements: r, accepted: a, payload, now, skew = SKEW_SECONDS, expiry = true }) {
	const no = (/** @type {string} */ reason) => ({ ok: /** @type {const} */ (false), reason });
	// 1 and 2: the core fields, on both sides and equal.
	if (r?.scheme !== SCHEME || a?.scheme !== SCHEME) return no('unsupported_scheme');
	if (a.network !== r.network) return no('network_mismatch');
	if (!networkOf(r.network)) return no('unsupported_network');
	if (r.asset !== ASSET || a.asset !== ASSET) return no('invalid_exact_lnbtc_asset');
	if (typeof r.amount !== 'string' || !AMOUNT.test(r.amount) || typeof a.amount !== 'string' || !AMOUNT.test(a.amount)) return no('invalid_exact_lnbtc_amount');
	if (a.amount !== r.amount) return no('invalid_exact_lnbtc_amount_mismatch');
	if (typeof r.payTo !== 'string' || !PAY_TO.test(r.payTo)) return no('invalid_exact_lnbtc_pay_to_malformed');
	if (a.payTo !== r.payTo) return no('invalid_exact_lnbtc_pay_to_mismatch');
	if (!positiveInteger(r.maxTimeoutSeconds)) return no('invalid_exact_lnbtc_max_timeout');
	if (a.maxTimeoutSeconds !== r.maxTimeoutSeconds) return no('invalid_exact_lnbtc_max_timeout_mismatch');
	// 3: the transfer method, the flow, the request binding, and every other field the server declares.
	if (methodOf(r.extra) !== TRANSFER_METHOD || methodOf(a.extra) !== TRANSFER_METHOD) return no('invalid_exact_lnbtc_asset_transfer_method');
	if (r.extra?.paymentFlow !== PAYMENT_FLOW || a.extra?.paymentFlow !== PAYMENT_FLOW) return no('invalid_exact_lnbtc_payment_flow');
	if (!bindingOk(r.extra) || !bindingOk(a.extra)) return no('invalid_exact_lnbtc_request_binding');
	if (a.extra.requestHash !== r.extra.requestHash || a.extra.requestBindingProfile !== r.extra.requestBindingProfile || jcs(a.extra.requestBindingParams) !== jcs(r.extra.requestBindingParams)) return no('invalid_exact_lnbtc_request_mismatch');
	for (const k of Object.keys(r.extra)) {
		if (['invoice', 'requestHash', 'requestBindingProfile', 'requestBindingParams', 'assetTransferMethod', 'paymentFlow'].includes(k)) continue;
		let same = false;
		try {
			same = Object.hasOwn(a.extra, k) && jcs(a.extra[k]) === jcs(r.extra[k]);
		} catch {
			// not a JSON value: not the same
		}
		if (!same) return no('invalid_exact_lnbtc_extra_mismatch');
	}
	// 4: both invoices are there; the accepted one is used.
	if (typeof r.extra.invoice !== 'string' || r.extra.invoice === '' || typeof a.extra.invoice !== 'string' || a.extra.invoice === '') return no('invalid_exact_lnbtc_invoice_missing');
	// 5: the accepted invoice, strictly decoded, against the server's terms.
	let invoice;
	try {
		invoice = decodeInvoice(a.extra.invoice);
	} catch {
		return no('invalid_exact_lnbtc_invoice_decode_failed');
	}
	const terms = { invoice, network: r.network, amount: r.amount, requestHash: r.extra.requestHash, payTo: r.payTo, maxTimeoutSeconds: r.maxTimeoutSeconds, now, skew };
	const before = invoiceProblem({ ...terms, expiry: false });
	if (before) return no(before);
	// 6: the preimage.
	const preimage = preimageProblem(payload?.preimage, invoice.paymentHash);
	if (preimage) return no(preimage);
	// 7: paid, but too late.
	if (expiry && invoiceProblem(terms)) return no('invalid_exact_lnbtc_invoice_expired');
	return { ok: true, paymentHash: invoice.paymentHash, msat: r.amount, invoiceEnd: invoice.timestamp + invoice.expiry };
}

/** The replay store's key of a payment: the network, a colon, the payment hash. @param {string} network @param {string} paymentHash */
export const consumptionKey = (network, paymentHash) => `${network}:${paymentHash}`;
