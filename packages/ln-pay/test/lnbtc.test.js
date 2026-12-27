// SPDX-License-Identifier: AGPL-3.0-or-later
// x402 `exact` on `lnbtc` against the spec's own test vectors
// (specs/schemes/exact/scheme_exact_lnbtc.md at 6fe0d4bf, "Request Binding
// Test Vectors"), and a phoenixd that is a function. No network; the key is
// the spec's test key, the preimage the spec's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { NETWORKS, ReceiverError, checkProof, consumptionKey, decodeInvoice, headerValueHash, httpBinding, isHttpParams, jcs, phoenixdReceiver } from '../src/index.js';
import { TEST_KEY, encodeInvoice, fakeReceiver, publicKeyOf } from './support/fake-receiver.js';

const MAINNET = NETWORKS.mainnet.caip2;
// The spec's example: GET https://api.example.com/article/A, 25 sats, made at 1700000000, holding 300 s.
const INVOICE = 'lnbc250n1pj48ugqpp54y3u9s8ylemsv8l3ewyzzu0klhujvuvmkl6llchq23vy8rzjsf0qsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygshp5p4nz8am4uqj4q8a87z3sk4x6yk4dv2mvel34epw68qqkwy0xcqvqxqzfvcqpjr4rx6ls6j5rpwknuea64evlk7yfx56wmqcer5eerekdsn9tlv6v4ex9mlz5dtm9qapl3svwlqcf7837dmjkru9z9w4h2rvm0md52w2sqxrwu5f';
const PAY_TO = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const PREIMAGE = '0001020304050607080900010203040506070809000102030405060708090102';
const PAYMENT_HASH = 'a923c2c0e4fe77061ff1cb882171f6fdf926719bb7f5ffe2e05458438c52825e';
const HASH_A = '0d6623f775e025501fa7f0a30b54da25aad62b6ccfe35c85da38016711e6c018';
const HASH_B = '4a99860f75eed1ea8178a5db488e044173bc570c8a6210f2c8590cdf8622d509';
const NOW = 1_700_000_000;

const requirements = (/** @type {Record<string, unknown>} */ extra = {}, /** @type {Record<string, unknown>} */ core = {}) => ({
	scheme: 'exact',
	network: MAINNET,
	amount: '25000',
	asset: 'BTC',
	payTo: PAY_TO,
	maxTimeoutSeconds: 300,
	...core,
	extra: { assetTransferMethod: 'bolt11', paymentFlow: 'upfront', requestHash: HASH_A, requestBindingProfile: 'http:1', requestBindingParams: { headers: [] }, invoice: INVOICE, ...extra }
});
const check = (/** @type {any} */ r, /** @type {any} */ a, /** @type {any} */ payload = { preimage: PREIMAGE }, now = NOW) => checkProof({ requirements: r, accepted: a, payload, now });
const reason = (/** @type {any[]} */ ...args) => {
	const r = check(.../** @type {[any, any]} */ (args));
	return r.ok ? 'ok' : r.reason;
};

test('the spec\'s invoice decodes: amount, times, hashes, and the key that signed it', () => {
	const i = decodeInvoice(INVOICE);
	assert.deepEqual(i, { currency: 'bc', msat: 25_000n, timestamp: NOW, expiry: 300, paymentHash: PAYMENT_HASH, descriptionHash: HASH_A, descriptionHashes: 1, descriptions: 0, payee: PAY_TO });
	assert.equal(publicKeyOf(TEST_KEY), PAY_TO);
	assert.equal(createHash('sha256').update(Buffer.from(PREIMAGE, 'hex')).digest('hex'), PAYMENT_HASH);
});

test('an invoice that is changed, cut or no invoice is refused', () => {
	// One character of the signed part changed: the checksum fails; with a fresh checksum the signer is another.
	assert.throws(() => decodeInvoice(INVOICE.replace('pp54y3', 'pp54y4')), /bech32/);
	assert.throws(() => decodeInvoice('lnbc1'), /bech32|short/);
	assert.throws(() => decodeInvoice(''), /not an invoice/);
	assert.throws(() => decodeInvoice(undefined), /not an invoice/);
	assert.throws(() => decodeInvoice(`${INVOICE.slice(0, 20)}${'q'.repeat(5000)}`), /not an invoice/);
	// An amount that is no whole millisatoshi (1 pico-bitcoin).
	assert.throws(() => decodeInvoice(encodeInvoice({ timestamp: NOW, paymentHash: PAYMENT_HASH }).replace(/^lnbc/, 'lnbc1p')), /bech32|millisatoshis/);
	// The same data under another amount: the signature covers the prefix, so the signer is no longer the node.
	const other = decodeInvoice(encodeInvoice({ timestamp: NOW, paymentHash: PAYMENT_HASH, descriptionHash: HASH_A, msat: 25_000n, key: '02'.repeat(32) }));
	assert.notEqual(other.payee, PAY_TO);
});

test('our own invoices read back: with and without the node\'s key written in, testnet, no expiry field', () => {
	const a = decodeInvoice(encodeInvoice({ timestamp: NOW, paymentHash: PAYMENT_HASH, descriptionHash: HASH_A, msat: 6000n, expiry: 300 }));
	assert.deepEqual([a.msat, a.expiry, a.payee, a.currency], [6000n, 300, PAY_TO, 'bc']);
	const b = decodeInvoice(encodeInvoice({ timestamp: NOW, paymentHash: PAYMENT_HASH, descriptionHash: HASH_A, msat: 1500n, expiry: null, node: true, currency: 'tb' }));
	assert.deepEqual([b.msat, b.expiry, b.payee, b.currency], [1500n, 3600, PAY_TO, 'tb']);
	const c = decodeInvoice(encodeInvoice({ timestamp: NOW, paymentHash: PAYMENT_HASH, description: 'coffee' }));
	assert.deepEqual([c.msat, c.descriptions, c.descriptionHash], [null, 1, null]);
});

test('JCS: sorted members, no whitespace, and nothing outside JSON', () => {
	assert.equal(jcs({ b: [1, 'x', null, true], a: { d: 1, c: 'é"\n' } }), '{"a":{"c":"é\\"\\n","d":1},"b":[1,"x",null,true]}');
	assert.throws(() => jcs({ a: '\ud800' }), /Unicode/);
	assert.throws(() => jcs({ a: Number.NaN }), /finite/);
	assert.throws(() => jcs({ a: undefined }), /JSON/);
});

test('the http:1 binding gives the spec\'s digests', () => {
	const a = httpBinding({ method: 'GET', url: 'https://api.example.com/article/A', bound: [] });
	assert.equal(a.description, '{"bodyHash":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855","domain":"x402:exact:lnbtc:bolt11:http:1","headers":[],"method":"GET","url":"https://api.example.com/article/A"}');
	assert.equal(a.requestHash, HASH_A);
	assert.equal(httpBinding({ method: 'GET', url: 'https://api.example.com/article/B', bound: [] }).requestHash, HASH_B);
	// Method, body and a bound header each change it; an absent header and an empty one differ.
	const base = { method: 'POST', url: 'https://api.example.com/x?b=1&a=2', bound: ['content-type'] };
	const one = httpBinding({ ...base, body: Buffer.from('{"a":1}'), headers: { 'content-type': 'application/json' } }).requestHash;
	assert.notEqual(one, httpBinding({ ...base, body: Buffer.from('{"a": 1}'), headers: { 'content-type': 'application/json' } }).requestHash);
	assert.notEqual(one, httpBinding({ ...base, body: Buffer.from('{"a":1}'), headers: { 'content-type': 'text/plain' } }).requestHash);
	assert.notEqual(one, httpBinding({ ...base, method: 'PUT', body: Buffer.from('{"a":1}'), headers: { 'content-type': 'application/json' } }).requestHash);
	assert.equal(one, httpBinding({ ...base, body: Buffer.from('{"a":1}'), headers: { 'content-type': '  application/json ', other: 'x' } }).requestHash);
	assert.equal(headerValueHash(undefined), '6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d');
	assert.notEqual(headerValueHash(''), headerValueHash(undefined));
	assert.throws(() => headerValueHash('é'), /ASCII/);
	for (const url of ['/relative', 'ftp://x/y', 'https://u:p@api.example.com/', 'https://api.example.com/a#b', 'https://api.example.com/ä']) assert.throws(() => httpBinding({ method: 'GET', url, bound: [] }), /URL/);
	assert.throws(() => httpBinding({ method: 'GET', url: 'https://api.example.com/', bound: ['b', 'a'] }), /sorted/);
});

test('the binding parameters of http:1: exactly a sorted list of lowercase header names', () => {
	assert.ok(isHttpParams({ headers: [] }));
	assert.ok(isHttpParams({ headers: ['content-encoding', 'content-type'] }));
	for (const bad of [null, {}, { headers: 'x' }, { headers: ['Content-Type'] }, { headers: ['b', 'a'] }, { headers: ['a', 'a'] }, { headers: ['payment-signature'] }, { headers: [], more: 1 }, { server: 'https://x', metadata: [] }]) assert.equal(isHttpParams(bad), false, JSON.stringify(bad));
});

test('the spec\'s settlement cases', () => {
	const r = requirements();
	// Unchanged; member order and a fresh invoice on the server's side do not matter.
	assert.deepEqual(check(r, requirements()), { ok: true, paymentHash: PAYMENT_HASH, msat: '25000', invoiceEnd: NOW + 300 });
	const fresh = encodeInvoice({ timestamp: NOW, paymentHash: 'ab'.repeat(32), descriptionHash: HASH_A, msat: 25_000n, expiry: 300 });
	assert.equal(reason(requirements({ invoice: fresh }), requirements()), 'ok');
	// Article A's proof for a request for article B.
	assert.equal(reason(requirements({ requestHash: HASH_B }), requirements()), 'invalid_exact_lnbtc_request_mismatch');
	// … with B's digest echoed too: the invoice still commits to A.
	assert.equal(reason(requirements({ requestHash: HASH_B }), requirements({ requestHash: HASH_B })), 'invalid_exact_lnbtc_invoice_request_mismatch');
	// A binding field missing on either side, an unknown profile, a parameter too many.
	for (const k of ['requestHash', 'requestBindingProfile', 'requestBindingParams']) {
		assert.equal(reason(requirements({ [k]: undefined }), requirements()), 'invalid_exact_lnbtc_request_binding');
		assert.equal(reason(requirements(), requirements({ [k]: undefined })), 'invalid_exact_lnbtc_request_binding');
	}
	assert.equal(reason(requirements({ requestBindingProfile: 'http:2' }), requirements({ requestBindingProfile: 'http:2' })), 'invalid_exact_lnbtc_request_binding');
	assert.equal(reason(requirements(), requirements({ requestBindingProfile: 'mcp:1', requestBindingParams: { server: 'https://api.example.com/mcp', metadata: [] } })), 'invalid_exact_lnbtc_request_binding');
	assert.equal(reason(requirements(), requirements({ requestBindingParams: { headers: [], more: 1 } })), 'invalid_exact_lnbtc_request_binding');
	// Only the accepted header list changed.
	assert.equal(reason(requirements(), requirements({ requestBindingParams: { headers: ['accept'] } })), 'invalid_exact_lnbtc_request_mismatch');
	// An inline description instead of a description hash.
	const inline = encodeInvoice({ timestamp: NOW, paymentHash: PAYMENT_HASH, description: 'article A', msat: 25_000n, expiry: 300 });
	assert.equal(reason(r, requirements({ invoice: inline })), 'invalid_exact_lnbtc_invoice_description');
});

test('every other check of the facilitator, each with its reason', () => {
	const r = requirements();
	const own = (/** @type {Parameters<typeof encodeInvoice>[0]} */ o) => encodeInvoice({ timestamp: NOW, paymentHash: PAYMENT_HASH, descriptionHash: HASH_A, msat: 25_000n, expiry: 300, ...o });
	const cases = /** @type {[string, any, any, any?, number?]} */ ([
		['unsupported_scheme', r, requirements({}, { scheme: 'onchain' })],
		['network_mismatch', r, requirements({}, { network: NETWORKS.testnet.caip2 })],
		['unsupported_network', requirements({}, { network: 'lnbtc:00' }), requirements({}, { network: 'lnbtc:00' })],
		['invalid_exact_lnbtc_asset', r, requirements({}, { asset: 'USDC' })],
		['invalid_exact_lnbtc_amount', r, requirements({}, { amount: '25000.0' })],
		['invalid_exact_lnbtc_amount', requirements({}, { amount: '0' }), requirements({}, { amount: '0' })],
		['invalid_exact_lnbtc_amount_mismatch', r, requirements({}, { amount: '1000' })],
		['invalid_exact_lnbtc_pay_to_malformed', requirements({}, { payTo: PAY_TO.toUpperCase() }), requirements({}, { payTo: PAY_TO.toUpperCase() })],
		['invalid_exact_lnbtc_pay_to_mismatch', r, requirements({}, { payTo: `03${PAY_TO.slice(2)}` })],
		['invalid_exact_lnbtc_max_timeout', requirements({}, { maxTimeoutSeconds: 0 }), requirements({}, { maxTimeoutSeconds: 0 })],
		['invalid_exact_lnbtc_max_timeout_mismatch', r, requirements({}, { maxTimeoutSeconds: 600 })],
		['invalid_exact_lnbtc_asset_transfer_method', r, requirements({ assetTransferMethod: 'bolt12' })],
		['ok', r, requirements({ assetTransferMethod: undefined })],
		['invalid_exact_lnbtc_payment_flow', r, requirements({ paymentFlow: undefined })],
		['invalid_exact_lnbtc_payment_flow', requirements({ paymentFlow: 'authorization' }), requirements({ paymentFlow: 'authorization' })],
		['invalid_exact_lnbtc_extra_mismatch', requirements({ note: 'a' }), requirements({ note: 'b' })],
		['ok', r, requirements({ clientNote: 'additive fields may stay' })],
		['invalid_exact_lnbtc_invoice_missing', r, requirements({ invoice: '' })],
		['invalid_exact_lnbtc_invoice_missing', requirements({ invoice: undefined }), r],
		['invalid_exact_lnbtc_invoice_decode_failed', r, requirements({ invoice: 'lnbc1notaninvoice' })],
		['invalid_exact_lnbtc_invoice_payee_mismatch', r, requirements({ invoice: own({ key: '03'.repeat(32) }) })],
		['invalid_exact_lnbtc_invoice_currency_mismatch', r, requirements({ invoice: own({ currency: 'tb' }) })],
		['invalid_exact_lnbtc_invoice_amount_mismatch', r, requirements({ invoice: own({ msat: 24_000n }) })],
		['invalid_exact_lnbtc_invoice_amount_mismatch', r, requirements({ invoice: own({ msat: null }) })],
		['invalid_exact_lnbtc_invoice_expiry_mismatch', r, requirements({ invoice: own({ expiry: 3600 }) })],
		['invalid_exact_lnbtc_invoice_expiry_mismatch', r, requirements({ invoice: own({ expiry: null }) })],
		['invalid_exact_lnbtc_invoice_created_in_future', r, requirements({ invoice: own({ timestamp: NOW + 61 }) })],
		['invalid_exact_lnbtc_preimage_hash_mismatch', r, requirements({ invoice: own({ timestamp: NOW + 60, paymentHash: 'ab'.repeat(32) }) })],
		['invalid_exact_lnbtc_preimage_missing', r, r, {}],
		['invalid_exact_lnbtc_preimage_missing', r, r, null],
		['invalid_exact_lnbtc_preimage_malformed', r, r, { preimage: `AB${PREIMAGE.slice(2)}` }],
		['invalid_exact_lnbtc_preimage_malformed', r, r, { preimage: 7 }],
		['invalid_exact_lnbtc_preimage_length', r, r, { preimage: PREIMAGE.slice(2) }],
		['invalid_exact_lnbtc_preimage_hash_mismatch', r, r, { preimage: `ff${PREIMAGE.slice(2)}` }],
		// Paid but expired: valid up to and at the end of the invoice plus the skew, not after.
		['ok', r, r, { preimage: PREIMAGE }, NOW + 360],
		['invalid_exact_lnbtc_invoice_expired', r, r, { preimage: PREIMAGE }, NOW + 361]
	]);
	for (const [expected, req, acc, ...rest] of /** @type {any[][]} */ (cases)) assert.equal(rest.length ? reason(req, acc, rest[0], rest[1] ?? NOW) : reason(req, acc), expected, expected);
	// A payment recorded before is checked without the expiry window.
	assert.equal(checkProof({ requirements: r, accepted: r, payload: { preimage: PREIMAGE }, now: NOW + 86_400, expiry: false }).ok, true);
	assert.equal(consumptionKey(MAINNET, PAYMENT_HASH), `lnbtc:000000000019d6689c085ae165831e93:${PAYMENT_HASH}`);
});

test('the fake node: a fresh invoice per call, signed by its key, and its preimage', async () => {
	const node = fakeReceiver({ now: () => new Date(NOW * 1000) });
	const a = await node.createInvoice({ sats: 6n, descriptionHash: HASH_A, expirySeconds: 300 });
	const b = await node.createInvoice({ sats: 6n, descriptionHash: HASH_A, expirySeconds: 300 });
	assert.notEqual(a.paymentHash, b.paymentHash);
	const i = decodeInvoice(a.bolt11);
	assert.deepEqual([i.msat, i.expiry, i.descriptionHash, i.payee, i.paymentHash, i.timestamp], [6000n, 300, HASH_A, await node.nodeId(), a.paymentHash, NOW]);
	assert.equal(createHash('sha256').update(Buffer.from(node.pay(a.paymentHash), 'hex')).digest('hex'), a.paymentHash);
	assert.throws(() => node.pay('00'.repeat(32)), /not an invoice/);
});

test('phoenixd: createinvoice and getinfo with the limited password, and no secret in an error', async () => {
	/** @type {{ url: string, init: any }[]} */
	const calls = [];
	const answers = /** @type {Record<string, () => Response>} */ ({
		'/getinfo': () => Response.json({ nodeId: PAY_TO, chain: 'mainnet' }),
		'/createinvoice': () => Response.json({ amountSat: 6, paymentHash: PAYMENT_HASH, serialized: INVOICE })
	});
	const fetch = /** @type {typeof globalThis.fetch} */ (async (url, init) => {
		calls.push({ url: String(url), init });
		return answers[new URL(String(url)).pathname]();
	});
	const node = phoenixdReceiver({ url: 'http://node.test:9740', password: 'made-up-limited-password', fetch });
	assert.equal(await node.nodeId(), PAY_TO);
	assert.deepEqual(await node.createInvoice({ sats: 6n, descriptionHash: HASH_A, expirySeconds: 300 }), { bolt11: INVOICE, paymentHash: PAYMENT_HASH });
	assert.equal(calls[1].url, 'http://node.test:9740/createinvoice');
	assert.equal(calls[1].init.method, 'POST');
	assert.equal(String(calls[1].init.body), `amountSat=6&descriptionHash=${HASH_A}&expirySeconds=300`);
	assert.equal(calls[1].init.headers.authorization, `Basic ${Buffer.from(':made-up-limited-password').toString('base64')}`);
	assert.equal(calls[1].init.redirect, 'error');

	// Refused, down, nonsense: an error that names the step, never the password or the answer's text.
	const failing = [
		[() => new Response('wrong password made-up-limited-password', { status: 401 }), /refused \(getinfo\): HTTP 401/],
		[() => { throw new Error('connect ECONNREFUSED http://:made-up-limited-password@node.test'); }, /did not answer/],
		[() => new Response('<html>'), /not JSON/],
		[() => Response.json({ nodeId: 'xyz' }), /no public key/]
	];
	for (const [answer, message] of /** @type {[() => Response, RegExp][]} */ (failing)) {
		answers['/getinfo'] = answer;
		await assert.rejects(node.nodeId(), (e) => e instanceof ReceiverError && message.test(e.message) && !/made-up/.test(e.message));
	}
	answers['/createinvoice'] = () => Response.json({ serialized: 5 });
	await assert.rejects(node.createInvoice({ sats: 6n, descriptionHash: HASH_A, expirySeconds: 300 }), /gave no invoice/);
	await assert.rejects(node.createInvoice({ sats: 0n, descriptionHash: HASH_A, expirySeconds: 300 }), /at least one satoshi/);
	await assert.rejects(node.createInvoice({ sats: 6n, descriptionHash: 'x', expirySeconds: 300 }), /description hash/);

	// A node that hangs is given up on.
	const slow = phoenixdReceiver({ url: 'http://node.test:9740/', password: 'p', timeoutMs: 20, fetch: /** @type {any} */ ((/** @type {any} */ _u, /** @type {any} */ init) => new Promise((_resolve, reject) => {
		// The abort timer does not keep the process alive; this one does, until the abort.
		const alive = setTimeout(() => {}, 5000);
		init.signal.addEventListener('abort', () => (clearTimeout(alive), reject(new Error('aborted'))));
	})) });
	await assert.rejects(slow.nodeId(), /did not answer/);

	assert.throws(() => phoenixdReceiver({ url: 'http://user:secret@node.test', password: 'p' }), /must not carry credentials/);
	assert.throws(() => phoenixdReceiver({ url: 'ftp://node.test', password: 'p' }), /http\(s\)/);
	assert.throws(() => phoenixdReceiver({ url: 'http://node.test', password: '' }), /LN_INVOICE_PASSWORD/);
});
