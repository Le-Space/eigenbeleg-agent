// SPDX-License-Identifier: AGPL-3.0-or-later
// A Lightning node in memory, for tests: it writes and signs BOLT11 invoices
// with a made-up key and "pays" them by handing out the preimage. No network,
// no money. Never used by the server itself: a key in a file is no node.

import { createHash, randomBytes } from 'node:crypto';

import { secp256k1 } from '@noble/curves/secp256k1.js';
import { bech32 } from '@scure/base';

/** The private key 1, as the x402 spec's test vector uses it: anybody's, nobody's. */
export const TEST_KEY = '0000000000000000000000000000000000000000000000000000000000000001';

const sha256 = (/** @type {Uint8Array} */ b) => createHash('sha256').update(b).digest();

/** Bytes as 5-bit words, the last filled with zero bits. @param {Uint8Array} bytes */
function wordsOf(bytes) {
	let acc = 0;
	let bits = 0;
	const out = [];
	for (const b of bytes) {
		acc = (acc << 8) | b;
		bits += 8;
		while (bits >= 5) {
			bits -= 5;
			out.push((acc >> bits) & 31);
			acc &= (1 << bits) - 1;
		}
	}
	if (bits > 0) out.push((acc << (5 - bits)) & 31);
	return out;
}

/** A number as big-endian 5-bit words, at least `min` of them. @param {number} n @param {number} [min] */
function numberWords(n, min = 1) {
	const out = [];
	for (let v = n; v > 0; v = Math.floor(v / 32)) out.unshift(v % 32);
	while (out.length < min) out.unshift(0);
	return out;
}

/** @param {number} tag @param {number[]} words */
const field = (tag, words) => [tag, ...numberWords(words.length, 2), ...words];

/** The public key of a private key: 66 hex. @param {string} key 64 hex */
export const publicKeyOf = (key) => Buffer.from(secp256k1.getPublicKey(Buffer.from(key, 'hex'), true)).toString('hex');

/**
 * A signed BOLT11 invoice.
 *
 * @param {object} o
 * @param {string} [o.key] the node's private key, 64 hex
 * @param {'bc' | 'tb'} [o.currency]
 * @param {bigint | null} [o.msat] null: no amount
 * @param {number} o.timestamp seconds since 1970
 * @param {string} o.paymentHash 64 hex
 * @param {string | null} [o.descriptionHash] 64 hex
 * @param {string | null} [o.description] an inline description (what the scheme refuses)
 * @param {number | null} [o.expiry] seconds; null: no expiry field
 * @param {boolean} [o.node] write the node's key into the invoice (`n`) instead of leaving it to the signature
 * @param {string} [o.secret] the payment secret, 64 hex
 */
export function encodeInvoice({ key = TEST_KEY, currency = 'bc', msat = null, timestamp, paymentHash, descriptionHash = null, description = null, expiry = 3600, node = false, secret = '11'.repeat(32) }) {
	const amount = msat === null ? '' : msat % 100n === 0n ? `${msat / 100n}n` : `${msat * 10n}p`;
	const prefix = `ln${currency}${amount}`;
	const hexWords = (/** @type {string} */ h) => wordsOf(Buffer.from(h, 'hex'));
	const words = [
		...numberWords(timestamp, 7),
		...field(1, hexWords(paymentHash)),
		...field(16, hexWords(secret)),
		...(descriptionHash ? field(23, hexWords(descriptionHash)) : []),
		...(description !== null ? field(13, wordsOf(Buffer.from(description, 'utf8'))) : []),
		...(expiry !== null ? field(6, numberWords(expiry)) : []),
		...(node ? field(19, hexWords(publicKeyOf(key))) : [])
	];
	// What is signed: the prefix and the data, filled to whole bytes.
	let acc = 0;
	let bits = 0;
	const data = [];
	for (const w of words) {
		acc = (acc << 5) | w;
		bits += 5;
		if (bits >= 8) {
			bits -= 8;
			data.push((acc >> bits) & 0xff);
			acc &= (1 << bits) - 1;
		}
	}
	if (bits > 0) data.push((acc << (8 - bits)) & 0xff);
	const digest = sha256(Buffer.concat([Buffer.from(prefix, 'utf8'), Uint8Array.from(data)]));
	const sig = secp256k1.sign(digest, Buffer.from(key, 'hex'), { prehash: false, format: 'recovered' });
	// noble writes the recovery byte first; BOLT11 wants it last.
	const signature = Uint8Array.from([...sig.slice(1), sig[0]]);
	return bech32.encode(prefix, [...words, ...wordsOf(signature)], false);
}

/**
 * A receiver as the API takes one (createInvoice, nodeId), with a payer beside it.
 *
 * @param {object} [o]
 * @param {string} [o.key]
 * @param {'bc' | 'tb'} [o.currency]
 * @param {() => Date} [o.now]
 */
export function fakeReceiver({ key = TEST_KEY, currency = 'bc', now = () => new Date() } = {}) {
	/** payment hash → preimage @type {Map<string, string>} */
	const preimages = new Map();
	const state = {
		/** true: the node does not answer */
		down: false,
		/** another key than the node's signs the next invoices (a node that is not ours) */
		signWith: /** @type {string | null} */ (null),
		/** every invoice asked for */
		asked: /** @type {{ sats: bigint, descriptionHash: string, expirySeconds: number, bolt11: string, paymentHash: string }[]} */ ([])
	};
	return {
		state,
		publicKey: publicKeyOf(key),
		/** @param {{ sats: bigint | number, descriptionHash: string, expirySeconds: number }} o */
		async createInvoice({ sats, descriptionHash, expirySeconds }) {
			if (state.down) throw new Error('the Lightning node did not answer (createinvoice)');
			const preimage = randomBytes(32);
			const paymentHash = sha256(preimage).toString('hex');
			preimages.set(paymentHash, preimage.toString('hex'));
			const bolt11 = encodeInvoice({ key: state.signWith ?? key, currency, msat: BigInt(sats) * 1000n, timestamp: Math.floor(now().getTime() / 1000), paymentHash, descriptionHash, expiry: expirySeconds });
			state.asked.push({ sats: BigInt(sats), descriptionHash, expirySeconds, bolt11, paymentHash });
			return { bolt11, paymentHash };
		},
		async nodeId() {
			if (state.down) throw new Error('the Lightning node did not answer (getinfo)');
			return publicKeyOf(key);
		},
		/** "Pays" an invoice of this node: its preimage. @param {string} paymentHash */
		pay(paymentHash) {
			const preimage = preimages.get(paymentHash);
			if (!preimage) throw new Error('not an invoice of this node');
			return preimage;
		}
	};
}
