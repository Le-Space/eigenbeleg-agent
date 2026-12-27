// SPDX-License-Identifier: AGPL-3.0-or-later
// A receiver that only creates invoices: phoenixd (github.com/ACINQ/phoenixd)
// over its HTTP API, with its `limited-access` password. That password reaches
// no endpoint that spends; the node, its seed and its channels live on another
// machine.
//
// Read in phoenixd's source, src/commonMain/kotlin/fr/acinq/phoenixd/Api.kt at
// commit 651a4bf57dc98bc4cd1bcbaafef481988deb7f8e (2026-12-17):
//   - HTTP Basic authentication; only the password counts, the user name is ignored.
//   - GET /getinfo → { nodeId, … } (either password).
//   - POST /createinvoice, a form with `amountSat`, `descriptionHash` (64 hex; instead
//     of `description`) and `expirySeconds` → { amountSat, paymentHash, serialized }
//     (either password).
//   - Paying and sending need the full-access password, which is never given here.
//
// The password is in no error and no log: errors name the step and the HTTP
// status, never the URL's credentials or the answer's text.

/**
 * @typedef {object} Receiver what the API needs of a Lightning node: invoices, and its public key
 * @property {(o: { sats: bigint | number, descriptionHash: string, expirySeconds: number }) => Promise<{ bolt11: string, paymentHash: string }>} createInvoice
 *   a fresh invoice for exactly `sats`, whose description hash is `descriptionHash` (64 hex), holding `expirySeconds`
 * @property {() => Promise<string>} nodeId the node's public key, 66 hex; doubles as the health check
 */

export class ReceiverError extends Error {
	/** @param {string} message */
	constructor(message) {
		super(message);
		this.name = 'ReceiverError';
	}
}

const HEX64 = /^[0-9a-f]{64}$/;

/**
 * @param {object} o
 * @param {string} o.url LN_INVOICE_URL: where phoenixd listens, e.g. http://node.internal:9740, reached over a private link only
 * @param {string} o.password LN_INVOICE_PASSWORD: phoenixd's limited-access password
 * @param {typeof fetch} [o.fetch]
 * @param {number} [o.timeoutMs] how long a call may take; a node that does not answer in time is treated as down
 * @returns {Receiver}
 */
export function phoenixdReceiver({ url, password, fetch: f = globalThis.fetch, timeoutMs = 3000 }) {
	let base;
	try {
		base = new URL(url);
	} catch {
		throw new ReceiverError('LN_INVOICE_URL is not a URL');
	}
	if (!/^https?:$/.test(base.protocol)) throw new ReceiverError('LN_INVOICE_URL must be an http(s) URL');
	if (base.username || base.password) throw new ReceiverError('LN_INVOICE_URL must not carry credentials; the password goes into LN_INVOICE_PASSWORD');
	if (!password) throw new ReceiverError('LN_INVOICE_PASSWORD is not set');
	const at = (/** @type {string} */ path) => new URL(path, base.href.endsWith('/') ? base.href : `${base.href}/`).href;
	const authorization = `Basic ${Buffer.from(`:${password}`).toString('base64')}`;

	/** @param {string} step @param {string} path @param {RequestInit} [init] */
	async function call(step, path, init = {}) {
		let res;
		try {
			res = await f(at(path), { ...init, headers: { ...init.headers, authorization, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
		} catch {
			throw new ReceiverError(`the Lightning node did not answer (${step})`);
		}
		if (!res.ok) throw new ReceiverError(`the Lightning node refused (${step}): HTTP ${res.status}`);
		try {
			return await res.json();
		} catch {
			throw new ReceiverError(`the Lightning node's answer is not JSON (${step})`);
		}
	}

	return {
		async createInvoice({ sats, descriptionHash, expirySeconds }) {
			const amount = BigInt(sats);
			if (amount < 1n) throw new ReceiverError('an invoice needs at least one satoshi');
			if (!HEX64.test(descriptionHash)) throw new ReceiverError('the description hash is not 64 hex characters');
			if (!Number.isSafeInteger(expirySeconds) || expirySeconds < 1) throw new ReceiverError('the expiry is not a number of seconds');
			const body = new URLSearchParams({ amountSat: amount.toString(), descriptionHash, expirySeconds: String(expirySeconds) });
			const answer = await call('createinvoice', 'createinvoice', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
			if (typeof answer?.serialized !== 'string' || typeof answer?.paymentHash !== 'string' || !HEX64.test(answer.paymentHash)) throw new ReceiverError('the Lightning node gave no invoice');
			return { bolt11: answer.serialized, paymentHash: answer.paymentHash };
		},
		async nodeId() {
			const answer = await call('getinfo', 'getinfo');
			if (typeof answer?.nodeId !== 'string' || !/^0[23][0-9a-f]{64}$/.test(answer.nodeId)) throw new ReceiverError('the Lightning node named no public key');
			return answer.nodeId;
		}
	};
}
