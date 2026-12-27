// SPDX-License-Identifier: AGPL-3.0-or-later
// A BOLT11 invoice, decoded strictly, with its signature checked.
// (github.com/lightning/bolts, 11-payment-encoding.md)
//
// Only what x402 `exact` on `lnbtc` asks of an invoice is read: the currency,
// the amount in millisatoshis, when it was made and how long it holds, the
// payment hash, the description hash, and the key that signed it. Anything
// malformed is an error, never a guess.

import { createHash } from 'node:crypto';

import { secp256k1 } from '@noble/curves/secp256k1.js';
import { bech32 } from '@scure/base';

/** A BOLT11 invoice without an expiry field holds an hour. */
export const DEFAULT_EXPIRY = 3600;
/** Longer than any invoice a node writes; bech32's own limit of 90 does not apply to BOLT11. */
const MAX_LENGTH = 4096;
/** Millisatoshis per bitcoin. */
const MSAT_PER_BTC = 100_000_000_000n;
const HRP = /^ln(bcrt|bc|tbs|tb)(?:([1-9]\d*)([munp]?))?$/;

const TAG = { p: 1, r: 3, 9: 5, x: 6, f: 9, d: 13, s: 16, n: 19, h: 23, c: 24, m: 27 };
/** The length in 5-bit words a field must have to count. */
const FIXED = { [TAG.p]: 52, [TAG.h]: 52, [TAG.s]: 52, [TAG.n]: 53 };

export class InvoiceError extends Error {
	/** @param {string} message */
	constructor(message) {
		super(message);
		this.name = 'InvoiceError';
	}
}

const sha256 = (/** @type {Uint8Array} */ b) => new Uint8Array(createHash('sha256').update(b).digest());
const hex = (/** @type {Uint8Array} */ b) => Buffer.from(b).toString('hex');

/**
 * 5-bit words as bytes. `pad`: a last, incomplete byte is filled with zero bits (what the signature
 * covers); otherwise left-over bits must be zero and are dropped (a field's content).
 * @param {number[]} words @param {boolean} pad
 */
function bytesOf(words, pad) {
	let acc = 0;
	let bits = 0;
	const out = [];
	for (const w of words) {
		acc = (acc << 5) | w;
		bits += 5;
		if (bits >= 8) {
			bits -= 8;
			out.push((acc >> bits) & 0xff);
			acc &= (1 << bits) - 1;
		}
	}
	if (bits > 0) {
		if (pad) out.push((acc << (8 - bits)) & 0xff);
		else if (acc !== 0) throw new InvoiceError('a field has bits left over');
	}
	return Uint8Array.from(out);
}

/** @param {number[]} words big-endian */
function numberOf(words) {
	let n = 0;
	for (const w of words) n = n * 32 + w;
	if (!Number.isSafeInteger(n)) throw new InvoiceError('a number is too large');
	return n;
}

/**
 * The amount in millisatoshis; null where the invoice names none. An amount that is no whole
 * number of millisatoshis is an error.
 * @param {string | undefined} digits @param {string | undefined} unit
 */
function msatOf(digits, unit) {
	if (digits === undefined) return null;
	const n = BigInt(digits);
	if (unit === '') return n * MSAT_PER_BTC;
	if (unit === 'm') return n * 100_000_000n;
	if (unit === 'u') return n * 100_000n;
	if (unit === 'n') return n * 100n;
	// pico-bitcoin: a tenth of a millisatoshi
	if (n % 10n !== 0n) throw new InvoiceError('the amount is no whole number of millisatoshis');
	return n / 10n;
}

/**
 * @typedef {object} Invoice
 * @property {'bc' | 'tb' | 'tbs' | 'bcrt'} currency bc: mainnet, tb: testnet
 * @property {bigint | null} msat the amount, in millisatoshis
 * @property {number} timestamp when it was made, in seconds since 1970
 * @property {number} expiry how long it holds, in seconds
 * @property {string} paymentHash 64 hex
 * @property {string | null} descriptionHash 64 hex, where there is exactly one
 * @property {number} descriptionHashes how many `h` fields
 * @property {number} descriptions how many `d` fields (inline descriptions)
 * @property {string} payee the key that signed it: 66 hex, compressed
 */

/**
 * Decodes an invoice and checks its signature. Throws InvoiceError for anything that is not a
 * well-formed, signed BOLT11 invoice with exactly one payment hash.
 *
 * @param {unknown} invoice
 * @returns {Invoice}
 */
export function decodeInvoice(invoice) {
	if (typeof invoice !== 'string' || invoice === '' || invoice.length > MAX_LENGTH) throw new InvoiceError('not an invoice');
	/** @type {{ prefix: string, words: number[] }} */
	let decoded;
	try {
		decoded = bech32.decode(/** @type {`${string}1${string}`} */ (invoice), false);
	} catch {
		throw new InvoiceError('not bech32');
	}
	const prefix = decoded.prefix.toLowerCase();
	const words = Array.from(decoded.words);
	const m = HRP.exec(prefix);
	if (!m) throw new InvoiceError('not a Lightning invoice of a known network');
	const msat = msatOf(m[2], m[3]);
	// 7 words of time, 104 of signature.
	if (words.length < 7 + 104) throw new InvoiceError('too short');
	const signed = words.slice(0, -104);
	const signature = bytesOf(words.slice(-104), false);
	const timestamp = numberOf(signed.slice(0, 7));

	/** @type {string[]} */
	const hashes = [];
	/** @type {string[]} */
	const descriptionHashes = [];
	/** @type {string[]} */
	const nodes = [];
	let descriptions = 0;
	let expiry = DEFAULT_EXPIRY;
	let expiries = 0;
	for (let i = 7; i < signed.length; ) {
		if (i + 3 > signed.length) throw new InvoiceError('a field is cut off');
		const tag = signed[i];
		const length = signed[i + 1] * 32 + signed[i + 2];
		const data = signed.slice(i + 3, i + 3 + length);
		if (data.length !== length) throw new InvoiceError('a field is cut off');
		i += 3 + length;
		if (tag in FIXED && length !== FIXED[tag]) throw new InvoiceError('a field has the wrong length');
		if (tag === TAG.p) hashes.push(hex(bytesOf(data, false)));
		else if (tag === TAG.h) descriptionHashes.push(hex(bytesOf(data, false)));
		else if (tag === TAG.n) nodes.push(hex(bytesOf(data, false)));
		else if (tag === TAG.d) descriptions += 1;
		else if (tag === TAG.x) {
			expiry = numberOf(data);
			expiries += 1;
		}
	}
	if (hashes.length !== 1) throw new InvoiceError('not exactly one payment hash');
	if (nodes.length > 1 || expiries > 1) throw new InvoiceError('a field stands twice');

	// The signature covers the prefix as it is written and the data before it, filled to whole bytes.
	const digest = sha256(Buffer.concat([Buffer.from(prefix, 'utf8'), bytesOf(signed, true)]));
	const recovery = signature[64];
	if (recovery > 3) throw new InvoiceError('the signature is malformed');
	/** @type {string} */
	let payee;
	try {
		const compact = signature.slice(0, 64);
		if (nodes.length) {
			[payee] = nodes;
			if (!secp256k1.verify(compact, digest, Buffer.from(payee, 'hex'), { prehash: false, lowS: false })) throw new Error('bad signature');
		} else {
			const recovered = Uint8Array.from([recovery, ...compact]);
			payee = hex(secp256k1.recoverPublicKey(recovered, digest, { prehash: false }));
		}
	} catch {
		throw new InvoiceError('the signature does not hold');
	}
	return {
		currency: /** @type {Invoice['currency']} */ (m[1]),
		msat,
		timestamp,
		expiry,
		paymentHash: hashes[0],
		descriptionHash: descriptionHashes.length === 1 ? descriptionHashes[0] : null,
		descriptionHashes: descriptionHashes.length,
		descriptions,
		payee
	};
}
