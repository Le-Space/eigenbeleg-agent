// SPDX-License-Identifier: AGPL-3.0-or-later
// Bitcoin over Lightning beside USDC (apps/api/src/lightning.js): the real x402
// middleware, and a Lightning node in memory that signs invoices with the
// spec's test key and "pays" them by handing out the preimage. No network, no
// node, no money: keys, rates and amounts are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import http from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { KeyPair } from '@near-js/crypto';
import { fixedRates } from '@le-space/eigenbeleg';
import { NETWORKS, decodeInvoice, httpBinding } from '@le-space/pay/lightning';
import { fakeReceiver } from '@le-space/pay/testing';
import { blocksFor } from '@eigenbeleg/pipeline';

import { createApp } from '../src/app.js';
import { KRAKEN_TICKER, QUOTE_RETRY_SECONDS, QUOTE_SECONDS, createBtcQuote } from '@le-space/pay/btc-quote';
import { satsFor } from '@le-space/pay/quote';
import { BOUND_HEADERS, REDEEM_SECONDS, createLightningStore, memoryLightningStore } from '../src/lightning.js';
import { createPaywall } from '../src/paywall.js';
import { checkLightning } from '../src/release.js';
import { paymentOf } from '../src/sales-notices.js';
import { createStore } from '../src/subscriptions.js';
import { recordedNear } from '../../agent/src/recorded.js';

const raw = JSON.parse(await readFile(new URL('../../../packages/pipeline/test/fixtures/relay-aurora-2026-11-01.json', import.meta.url), 'utf8'));
const START = new Date('2026-11-06T10:00:00Z');
const job = {
	chain: 'near',
	network: 'mainnet',
	addresses: ['relay.aurora'],
	period: { from: '2026-11-01', to: '2026-11-01' },
	payer: { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' },
	number: 'EB-2026-042',
	includeKinds: ['fee', 'storage']
};
const LN = NETWORKS.mainnet.caip2;
const near = () => ({ mode: /** @type {const} */ ('x402'), networks: ['near:testnet'], allowTestnet: true, payTo: 'wolkenfabrik.testnet', relayerId: 'relayer.testnet', relayerKey: KeyPair.fromRandom('ed25519').toString() });

/** A port nobody listens on: the public URL has to be known before the server starts. */
const freePort = () =>
	new Promise((resolve) => {
		const s = createServer().listen(0, '127.0.0.1', () => {
			const { port } = /** @type {any} */ (s.address());
			s.close(() => resolve(port));
		});
	});

/**
 * An API that takes Bitcoin over Lightning beside testnet USDC, with a node in memory.
 * @param {{ lightning?: boolean, down?: boolean, subscriptions?: any }} [o] lightning false: the API as it is without any LN_ setting
 */
async function setup({ lightning = true, down = false, subscriptions } = {}) {
	const clock = { now: START };
	const node = fakeReceiver({ now: () => clock.now });
	node.state.down = down;
	const store = memoryLightningStore();
	/** What the server reads; a test can make a read fail, or slow. */
	const reads = { fail: false, wait: /** @type {Promise<void> | null} */ (null) };
	const fetchNear = recordedNear(raw);
	const deps = {
		fetch: /** @type {typeof fetch} */ (async (...args) => {
			if (reads.wait) await reads.wait;
			if (reads.fail) throw new Error('the chain cannot be read');
			return fetchNear(...args);
		}),
		rates: fixedRates({ NEAR: '2' }),
		now: () => new Date('2026-11-06T10:00:00Z'),
		blocks: blocksFor({})
	};
	const market = { rate: /** @type {{ usdPerBtc: string, at: string, source: string } | null} */ ({ usdPerBtc: '90000', at: START.toISOString(), source: 'made up' }) };
	/** @type {string[]} */
	const logged = [];
	const port = await freePort();
	const base = `http://127.0.0.1:${port}`;
	const paywall = await createPaywall({
		...near(),
		log: (l) => logged.push(l),
		...(lightning ? { lightning: { receiver: node, payTo: node.publicKey, store, quote: { rate: async () => market.rate }, eurRate: async () => ({ rate: '80000', source: 'made up, day rate' }), publicUrl: base, now: () => clock.now } } : {})
	});
	const server = createApp({ paywall, deps, log: (l) => logged.push(l), web: null, publicUrl: base, ...(subscriptions ? { subscriptions, mailer: { send: async () => {} } } : {}) }).listen(port, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	/** @param {unknown} body an object, or the bytes as text @param {Record<string, string>} [headers] @param {string} [path] */
	const post = (body, headers = {}, path = '/eigenbeleg') => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
	/** @param {Response} r */
	const required = (r) => JSON.parse(Buffer.from(r.headers.get('payment-required') ?? '', 'base64').toString());
	/** The Lightning offer of a request's 402, or undefined. @param {unknown} [body] @param {string} [path] */
	const offerOf = async (body = job, path = '/eigenbeleg') => required(await post(body, {}, path)).accepts.find((/** @type {any} */ a) => a.network === LN);
	/** The header a client sends after paying the offer's invoice. @param {any} accepted @param {string} [preimage] */
	const pay = (accepted, preimage = node.pay(decodeInvoice(accepted.extra.invoice).paymentHash)) => ({ 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify({ x402Version: 2, accepted, payload: { preimage } })).toString('base64') });
	/** Why a payment was refused: the settlement's reason (PAYMENT-RESPONSE), else the 402's error. @param {Response} r */
	const why = (r) => {
		const settled = r.headers.get('payment-response');
		return settled ? JSON.parse(Buffer.from(settled, 'base64').toString()).errorReason : required(r).error;
	};
	const key = (/** @type {any} */ accepted) => `${LN}:${decodeInvoice(accepted.extra.invoice).paymentHash}`;
	return { clock, node, store, reads, market, logged, paywall, base, post, required, why, offerOf, pay, key, close: () => server.close() };
}
/** @param {{ clock: { now: Date } }} t @param {number} seconds */
const later = (t, seconds) => void (t.clock.now = new Date(t.clock.now.getTime() + seconds * 1000));
const sha256 = (/** @type {string} */ hex) => createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');

test('without the LN_ settings nothing is there: no offer, no key of the paywall, and every served text as it is', async () => {
	const off = await setup({ lightning: false });
	const on = await setup();
	try {
		assert.deepEqual(Object.keys(off.paywall).sort(), ['info', 'middleware', 'relayers', 'step']);
		const r = await off.post(job);
		assert.equal(r.status, 402);
		assert.deepEqual(off.required(r).accepts.map((/** @type {any} */ a) => a.network), ['near:testnet']);
		// Switched on, the texts still do not name Lightning (they are a later step): the same bytes as without it.
		for (const path of ['/', '/llms.txt', '/openapi.json', '/.well-known/agent-registration.json', '/.well-known/x402']) {
			const [a, b] = await Promise.all([fetch(`${off.base}${path}`), fetch(`${on.base}${path}`)]);
			const [x, y] = [(await a.text()).replaceAll(off.base, 'BASE'), (await b.text()).replaceAll(on.base, 'BASE')];
			assert.equal(y, x, path);
			assert.doesNotMatch(y, /lnbtc|lightning|bolt11/i, path);
		}
		// … and with the node down, the 402 is the one of an instance without Lightning.
		on.node.state.down = true;
		later(on, 60);
		const [x, y] = [off.required(r), on.required(await on.post(job))];
		assert.deepEqual({ ...y, resource: { ...y.resource, url: 'URL' } }, { ...x, resource: { ...x.resource, url: 'URL' } });
	} finally {
		off.close();
		on.close();
	}
});

test('the 402 offers Bitcoin over Lightning beside USDC: a fresh invoice for exactly this request, as the spec asks', async () => {
	const t = await setup();
	try {
		const first = await t.post(job);
		assert.equal(first.status, 402);
		const { accepts, resource } = t.required(first);
		assert.deepEqual(accepts.map((/** @type {any} */ a) => [a.scheme, a.network]), [['exact', 'near:testnet'], ['exact', LN]]);
		const offer = accepts[1];
		// $0.005 at 90,000 USD per BTC: 5.56 satoshis, rounded up to 6; the amount is in millisatoshis.
		assert.deepEqual([offer.asset, offer.amount, offer.payTo, offer.maxTimeoutSeconds], ['BTC', '6000', t.node.publicKey, 300]);
		assert.deepEqual(Object.keys(offer.extra).sort(), ['assetTransferMethod', 'invoice', 'paymentFlow', 'requestBindingParams', 'requestBindingProfile', 'requestHash']);
		assert.deepEqual([offer.extra.assetTransferMethod, offer.extra.paymentFlow, offer.extra.requestBindingProfile, offer.extra.requestBindingParams], ['bolt11', 'upfront', 'http:1', { headers: ['content-encoding', 'content-type'] }]);
		// What a client checks before it pays: the hash is over its own request, and the invoice commits to it.
		const mine = httpBinding({ method: 'POST', url: `${t.base}/eigenbeleg`, body: Buffer.from(JSON.stringify(job)), headers: { 'content-type': 'application/json' }, bound: [...BOUND_HEADERS] });
		assert.equal(resource.url, `${t.base}/eigenbeleg`);
		assert.equal(offer.extra.requestHash, mine.requestHash);
		const invoice = decodeInvoice(offer.extra.invoice);
		assert.deepEqual([invoice.currency, invoice.msat, invoice.expiry, invoice.descriptionHash, invoice.descriptions, invoice.payee, invoice.timestamp], ['bc', 6000n, 300, mine.requestHash, 0, t.node.publicKey, START.getTime() / 1000]);
		// The node was asked for whole satoshis, this hash, this expiry.
		assert.deepEqual(t.node.state.asked.map((a) => [a.sats, a.descriptionHash, a.expirySeconds]), [[6n, mine.requestHash, 300]]);
		// Every challenge has an invoice of its own; the same request has the same hash.
		const again = await t.offerOf();
		assert.notEqual(again.extra.invoice, offer.extra.invoice);
		assert.equal(again.extra.requestHash, offer.extra.requestHash);
		// The price follows the document, converted once: $0.10 → 112 sat, both ($0.105) → 117 sat.
		assert.equal((await t.offerOf({ ...job, document: 'kontoauszug' })).amount, '112000');
		assert.equal((await t.offerOf({ ...job, document: 'beide', format: 'zip' })).amount, '117000');
		// … and the rate of the moment: at 45,000 the same document costs twice the satoshis.
		t.market.rate = { usdPerBtc: '45000', at: START.toISOString(), source: 'made up' };
		assert.equal((await t.offerOf()).amount, '12000');
	} finally {
		t.close();
	}
});

test('paid: the preimage opens the request once; the answer names the payment hash and no payer', async () => {
	const t = await setup();
	try {
		const offer = await t.offerOf();
		const header = t.pay(offer);
		const preimage = JSON.parse(Buffer.from(header['PAYMENT-SIGNATURE'], 'base64').toString()).payload.preimage;
		const paid = await t.post(job, header);
		assert.equal(paid.status, 200);
		assert.equal(paid.headers.get('content-type'), 'application/pdf');
		const receipt = JSON.parse(Buffer.from(paid.headers.get('payment-response') ?? '', 'base64').toString());
		const paymentHash = decodeInvoice(offer.extra.invoice).paymentHash;
		assert.deepEqual([receipt.success, receipt.transaction, receipt.network, receipt.payer], [true, paymentHash, LN, undefined]);
		assert.equal(sha256(preimage), paymentHash);
		// The record: hashes, the amount, its EUR value at the day's rate; no preimage, no invoice.
		const record = /** @type {any} */ (await t.store.get(t.key(offer)));
		assert.deepEqual({ ...record, deliveredAt: 'set' }, { v: 1, network: LN, paymentHash, request: offer.extra.requestHash, msat: '6000', eur: { amount: '0.004800', rate: '80000', source: 'made up, day rate', date: '2026-11-06' }, seenAt: START.toISOString(), deliveredAt: 'set' });
		assert.equal(record.deliveredAt, START.toISOString());
		// The same proof again: used.
		const second = await t.post(job, header);
		assert.equal(second.status, 402);
		assert.equal(t.why(second), 'duplicate_settlement');
		// The preimage is in no log line.
		assert.ok(!t.logged.join('\n').includes(preimage));
		// A client may leave the transfer method out of what it echoes: it defaults to bolt11.
		const { assetTransferMethod: _method, ...extra } = (await t.offerOf()).extra;
		const bare = await t.post(job, t.pay({ ...offer, extra }));
		assert.equal(bare.status, 200);
		// A sale notice names satoshis, not dollars.
		assert.deepEqual(paymentOf(header['PAYMENT-SIGNATURE']), { network: LN, paid: '6 sat' });
	} finally {
		t.close();
	}
});

test('a proof counts for its own request only: other bytes, another document, another route are refused', async () => {
	const t = await setup();
	try {
		const offer = await t.offerOf();
		const header = t.pay(offer);
		// The same JSON with other whitespace is other bytes.
		for (const body of [JSON.stringify(job, null, 1), { ...job, number: 'EB-2026-043' }, { ...job, document: 'kontoauszug' }]) {
			const r = await t.post(body, header);
			assert.equal(r.status, 402, JSON.stringify(body).slice(0, 40));
		}
		// Echoing the other request's hash does not help: the invoice still commits to the first.
		const other = { ...job, number: 'EB-2026-043' };
		const theirs = await t.offerOf(other);
		const forged = t.pay({ ...offer, extra: { ...offer.extra, requestHash: theirs.extra.requestHash } }, t.node.pay(decodeInvoice(offer.extra.invoice).paymentHash));
		const r = await t.post(other, forged);
		assert.equal(r.status, 402);
		assert.equal(t.why(r), 'invalid_exact_lnbtc_invoice_request_mismatch');
		// Another content type is another request.
		assert.equal((await t.post(job, { ...header, 'content-type': 'application/json; charset=utf-8' })).status, 402);
		// Nothing was recorded, so the proof still buys what it was made for.
		assert.equal(await t.store.get(t.key(offer)), null);
		assert.equal((await t.post(job, header)).status, 200);
	} finally {
		t.close();
	}
});

test('what is not a paid invoice of this node is refused, each with the spec\'s reason', async () => {
	const t = await setup();
	try {
		const offer = await t.offerOf();
		const why = async (/** @type {Record<string, string>} */ header) => {
			const r = await t.post(job, header);
			assert.equal(r.status, 402);
			return t.why(r);
		};
		assert.equal(await why(t.pay(offer, 'ab'.repeat(32))), 'invalid_exact_lnbtc_preimage_hash_mismatch');
		assert.equal(await why(t.pay(offer, 'AB'.repeat(32))), 'invalid_exact_lnbtc_preimage_malformed');
		assert.equal(await why(t.pay(offer, 'ab')), 'invalid_exact_lnbtc_preimage_length');
		// An invoice of another node for the same request, paid: its preimage is real, its signer is not ours.
		const stranger = fakeReceiver({ key: '07'.repeat(32), now: () => t.clock.now });
		const theirs = await stranger.createInvoice({ sats: 6n, descriptionHash: offer.extra.requestHash, expirySeconds: 300 });
		assert.equal(await why(t.pay({ ...offer, extra: { ...offer.extra, invoice: theirs.bolt11 } }, stranger.pay(theirs.paymentHash))), 'invalid_exact_lnbtc_invoice_payee_mismatch');
		// Paid, but presented too late for the first time: valid up to the invoice's end and a minute, not after.
		later(t, 361);
		assert.equal(await why(t.pay(offer)), 'invalid_exact_lnbtc_invoice_expired');
		assert.equal(await t.store.get(t.key(offer)), null);
		for (const line of t.logged) assert.doesNotMatch(line, /lnbc/);
	} finally {
		t.close();
	}
});

test('a read that fails after the payment: the same proof is taken again for 7 days, then delivered once', async () => {
	const t = await setup();
	try {
		const offer = await t.offerOf();
		const header = t.pay(offer);
		t.reads.fail = true;
		const failed = await t.post(job, header);
		assert.equal(failed.status, 502);
		// The payment is recorded, not delivered.
		const seen = /** @type {any} */ (await t.store.get(t.key(offer)));
		assert.deepEqual([seen.request, seen.deliveredAt], [offer.extra.requestHash, null]);
		// Days later the invoice has long expired; the recorded payment still buys its request, at the price it paid.
		t.reads.fail = false;
		later(t, 6 * 86_400);
		t.market.rate = { usdPerBtc: '30000', at: t.clock.now.toISOString(), source: 'made up' };
		// … but no other request.
		assert.equal((await t.post({ ...job, number: 'EB-2026-043' }, header)).status, 402);
		const invoicesBefore = t.node.state.asked.length;
		const paid = await t.post(job, header);
		assert.equal(paid.status, 200);
		assert.equal(JSON.parse(Buffer.from(paid.headers.get('payment-response') ?? '', 'base64').toString()).transaction, seen.paymentHash);
		// A payment that holds asks the node for nothing.
		assert.equal(t.node.state.asked.length, invoicesBefore);
		assert.equal((/** @type {any} */ (await t.store.get(t.key(offer)))).deliveredAt, t.clock.now.toISOString());
		const again = await t.post(job, header);
		assert.equal(again.status, 402);

		// Never delivered, and the 7 days are over: no longer redeemed here.
		t.market.rate = { usdPerBtc: '90000', at: t.clock.now.toISOString(), source: 'made up' };
		const late = await t.offerOf();
		t.reads.fail = true;
		assert.equal((await t.post(job, t.pay(late))).status, 502);
		t.reads.fail = false;
		later(t, REDEEM_SECONDS + 1);
		const tooLate = await t.post(job, t.pay(late));
		assert.equal(tooLate.status, 402);
		assert.equal(t.why(tooLate), 'duplicate_settlement');
	} finally {
		t.close();
	}
});

test('the same proof twice at once: one request is served, the other waits', async () => {
	const t = await setup();
	try {
		const offer = await t.offerOf();
		const header = t.pay(offer);
		/** @type {() => void} */
		let release = () => {};
		t.reads.wait = new Promise((r) => (release = r));
		const one = t.post(job, header);
		await new Promise((r) => setTimeout(r, 100));
		const two = await t.post(job, header);
		assert.equal(two.status, 409);
		assert.match((await two.json()).error, /^exact_lnbtc_payment_in_use/);
		release();
		assert.equal((await one).status, 200);
	} finally {
		t.close();
	}
});

test('Lightning is left out of the 402 when there is no rate, no node, a wrong node, or a request it cannot be tied to', async () => {
	const t = await setup();
	try {
		const networks = async (/** @type {Promise<Response>} */ r) => t.required(await r).accepts.map((/** @type {any} */ a) => a.network);
		assert.deepEqual(await networks(t.post(job)), ['near:testnet', LN]);
		// No rate: nothing is guessed.
		const rate = t.market.rate;
		t.market.rate = null;
		assert.deepEqual(await networks(t.post(job)), ['near:testnet']);
		t.market.rate = rate;
		// The node does not answer: left out, and not asked again at once.
		t.node.state.down = true;
		assert.deepEqual(await networks(t.post(job)), ['near:testnet']);
		t.node.state.down = false;
		const asked = t.node.state.asked.length;
		assert.deepEqual(await networks(t.post(job)), ['near:testnet']);
		assert.equal(t.node.state.asked.length, asked);
		later(t, 16);
		assert.deepEqual(await networks(t.post(job)), ['near:testnet', LN]);
		// The node hands out an invoice another key signed: never offered.
		t.node.state.signWith = '09'.repeat(32);
		assert.deepEqual(await networks(t.post(job)), ['near:testnet']);
		t.node.state.signWith = null;
		later(t, 16);
		// A GET asks the price of another request than itself; a compressed body is not seen as sent.
		assert.deepEqual(await networks(fetch(`${t.base}/eigenbeleg`)), ['near:testnet']);
		// A body that is not JSON is not parsed, so its bytes are not in hand: nothing to tie an invoice to.
		assert.deepEqual(await networks(t.post('chain=near', { 'content-type': 'text/plain' })), ['near:testnet']);
		// Another host than the public one (a proxy that rewrites it, a guess): no invoice for a URL that is not ours.
		const foreign = await new Promise((resolve, reject) => {
			const req = http.request(`${t.base}/eigenbeleg`, { method: 'POST', headers: { host: 'elsewhere.example', 'content-type': 'application/json' } }, (res) => {
				res.resume();
				res.on('end', () => resolve(JSON.parse(Buffer.from(String(res.headers['payment-required']), 'base64').toString())));
			});
			req.on('error', reject);
			req.end(JSON.stringify(job));
		});
		assert.deepEqual(/** @type {any} */ (foreign).accepts.map((/** @type {any} */ a) => a.network), ['near:testnet']);
		assert.deepEqual(await networks(t.post(job)), ['near:testnet', LN]);
		// No secret and no invoice in what was logged.
		assert.ok(t.logged.some((l) => /lightning: the node created no invoice/.test(l)));
		assert.ok(t.logged.some((l) => /invalid_exact_lnbtc_invoice_payee_mismatch/.test(l)));
	} finally {
		t.close();
	}
});

test('invoices are rationed: beyond a few per minute per IP the offer is left out', async () => {
	const clock = { now: START };
	const node = fakeReceiver({ now: () => clock.now });
	const port = await freePort();
	const base = `http://127.0.0.1:${port}`;
	const paywall = await createPaywall({ ...near(), log: () => {}, lightning: { receiver: node, payTo: node.publicKey, store: memoryLightningStore(), quote: { rate: async () => ({ usdPerBtc: '90000', at: '', source: '' }) }, publicUrl: base, now: () => clock.now, perIpPerMinute: 2 } });
	const server = createApp({ paywall, log: () => {}, web: null, publicUrl: base }).listen(port, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	try {
		const seen = [];
		for (let i = 0; i < 3; i += 1) {
			const r = await fetch(`${base}/eigenbeleg`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(job) });
			seen.push(JSON.parse(Buffer.from(r.headers.get('payment-required') ?? '', 'base64').toString()).accepts.length);
		}
		assert.deepEqual(seen, [2, 2, 1]);
		assert.equal(node.state.asked.length, 2);
	} finally {
		server.close();
	}
});

test('the subscription routes take it too, at months × the price, converted once', async (ctx) => {
	const dir = await mkdtemp(join(tmpdir(), 'eigenbeleg-ln-subs-'));
	ctx.after(() => rm(dir, { recursive: true, force: true }));
	const t = await setup({ subscriptions: createStore({ dir, key: 'test-only-subscription-key-0123' }) });
	try {
		const body = { chain: 'near', network: 'mainnet', addresses: ['relay.aurora'], payer: job.payer, email: 'belege@example.org' };
		// Twelve statements: $1.20 → 1,334 sat; three: $0.30 → 334 sat.
		const year = await t.offerOf(body, '/eigenbeleg/subscribe');
		assert.equal(year.amount, '1334000');
		const three = await t.offerOf(body, '/eigenbeleg/subscribe/3');
		assert.equal(three.amount, '334000');
		assert.equal(three.extra.requestHash, httpBinding({ method: 'POST', url: `${t.base}/eigenbeleg/subscribe/3`, body: Buffer.from(JSON.stringify(body)), headers: { 'content-type': 'application/json' }, bound: [...BOUND_HEADERS] }).requestHash);
		// A proof for three months does not buy twelve.
		assert.equal((await t.post(body, t.pay(three), '/eigenbeleg/subscribe')).status, 402);
		const paid = await t.post(body, t.pay(three), '/eigenbeleg/subscribe/3');
		assert.equal(paid.status, 200);
		assert.equal((await paid.json()).monthsLeft ?? 3, 3);
		assert.equal((await t.post(body, t.pay(three), '/eigenbeleg/subscribe/3')).status, 402);
	} finally {
		t.close();
	}
});

test('at start the node\'s key is held against LN_PAYTO; a node that is down only keeps the offer out', async () => {
	const node = fakeReceiver();
	const shared = { store: memoryLightningStore(), quote: { rate: async () => null }, publicUrl: 'https://eigenbeleg.example.org' };
	await assert.rejects(createPaywall({ ...near(), lightning: { ...shared, receiver: node, payTo: `03${'ab'.repeat(32)}` } }), /LN_PAYTO is not the public key of the node/);
	await assert.rejects(createPaywall({ ...near(), lightning: { ...shared, receiver: node, payTo: 'not-a-key' } }), /LN_PAYTO must be the Lightning node's public key/);
	await assert.rejects(createPaywall({ ...near(), lightning: { ...shared, receiver: node, payTo: node.publicKey, publicUrl: '' } }), /needs PUBLIC_URL/);
	await assert.rejects(createPaywall({ ...near(), mode: /** @type {any} */ ('none'), lightning: { ...shared, receiver: node, payTo: node.publicKey } }), /needs PAYWALL=x402/);
	// A production build never takes it, whatever is set.
	await assert.rejects(createPaywall({ mode: 'x402', networks: ['near:mainnet'], production: true, payTo: 'wolkenfabrik.near', relayerId: 'relayer.near', relayerKey: KeyPair.fromRandom('ed25519').toString(), lightning: { ...shared, receiver: node, payTo: node.publicKey } }), /production build: payment over Lightning is not released/);
	/** @type {string[]} */
	const logged = [];
	node.state.down = true;
	const paywall = await createPaywall({ ...near(), log: (l) => logged.push(l), lightning: { ...shared, receiver: node, payTo: node.publicKey } });
	assert.deepEqual(paywall.lightning, { network: LN, ready: false });
	assert.match(logged.join('\n'), /the node cannot be asked for its public key/);
});

test('release.js: every LN_ setting is refused in production; outside it they come together', () => {
	const base = { production: false, allowTestnet: false, mode: 'x402' };
	const all = { LN_INVOICE_URL: 'http://node.test:9740', LN_INVOICE_PASSWORD: 'made-up', LN_PAYTO: `02${'ab'.repeat(32)}` };
	assert.equal(checkLightning({ ...base, env: {} }), false);
	assert.equal(checkLightning({ ...base, env: { LN_INVOICE_URL: ' ', OTHER: 'x' } }), false);
	assert.equal(checkLightning({ ...base, production: true, env: {} }), false);
	assert.equal(checkLightning({ ...base, env: all }), true);
	for (const k of Object.keys(all)) {
		assert.throws(() => checkLightning({ ...base, production: true, env: { [k]: /** @type {any} */ (all)[k] } }), /production build: .*not released yet/);
		assert.throws(() => checkLightning({ ...base, env: { ...all, [k]: '' } }), new RegExp(`missing: ${k}`));
	}
	assert.throws(() => checkLightning({ ...base, production: true, env: all }), /LN_INVOICE_URL, LN_INVOICE_PASSWORD, LN_PAYTO is set/);
	assert.throws(() => checkLightning({ ...base, mode: 'none', env: all }), /needs PAYWALL=x402/);
	assert.throws(() => checkLightning({ ...base, env: { ...all, LN_NETWORK: 'signet' } }), /LN_NETWORK/);
	assert.throws(() => checkLightning({ ...base, env: { ...all, LN_NETWORK: 'testnet' } }), /EIGENBELEG_DEV_TESTNET=1/);
	assert.equal(checkLightning({ ...base, allowTestnet: true, env: { ...all, LN_NETWORK: 'testnet' } }), true);
	// The message names the settings, never their values.
	try {
		checkLightning({ ...base, production: true, env: all });
	} catch (e) {
		assert.doesNotMatch(/** @type {Error} */ (e).message, /made-up|node\.test/);
	}
});

test('the replay store on disk: one file per payment, claimed once, across a restart', async (ctx) => {
	const dir = await mkdtemp(join(tmpdir(), 'eigenbeleg-ln-'));
	ctx.after(() => rm(dir, { recursive: true, force: true }));
	const hash = 'ab'.repeat(32);
	const key = `${LN}:${hash}`;
	const record = /** @type {import('../src/lightning.js').LightningRecord} */ ({ v: 1, network: LN, paymentHash: hash, request: 'cd'.repeat(32), msat: '6000', eur: null, seenAt: START.toISOString(), deliveredAt: null });
	const store = createLightningStore({ dir: join(dir, 'lnbtc') });
	assert.equal(await store.get(key), null);
	// Two requests with one proof at once: one records it.
	assert.deepEqual((await Promise.all([store.claim(key, record), store.claim(key, record)])).sort(), [false, true]);
	assert.deepEqual(await readdir(join(dir, 'lnbtc')), [`000000000019d6689c085ae165831e93-${hash}.json`]);
	// Another process, later: it is still there.
	const restarted = createLightningStore({ dir: join(dir, 'lnbtc') });
	assert.deepEqual(await restarted.get(key), record);
	assert.equal(await restarted.claim(key, record), false);
	await restarted.put(key, { ...record, deliveredAt: '2026-11-06T10:05:00.000Z' });
	assert.equal((/** @type {any} */ (await store.get(key))).deliveredAt, '2026-11-06T10:05:00.000Z');
	assert.deepEqual(await readdir(join(dir, 'lnbtc')), [`000000000019d6689c085ae165831e93-${hash}.json`]);
	// The same hash on testnet is another payment; a key that is none names no file.
	assert.equal(await store.claim(`${NETWORKS.testnet.caip2}:${hash}`, record), true);
	await assert.rejects(store.get('lnbtc:../../etc/passwd'), /not a Lightning payment/);
});

test('the price in satoshis: exact, rounded up, never below one', () => {
	assert.equal(satsFor('$0.005', '90000'), 6n);
	assert.equal(satsFor('$0.10', '90000'), 112n);
	assert.equal(satsFor('$0.105', '90000'), 117n);
	assert.equal(satsFor('$1.20', '90000'), 1334n);
	// Exactly a whole number stays it; a hair above goes up.
	assert.equal(satsFor('$1', '100000'), 1000n);
	assert.equal(satsFor('$1', '99999.99'), 1001n);
	assert.equal(satsFor('$0.000001', '9000000'), 1n);
	assert.equal(satsFor('$0.005', '90000.12345678'), 6n);
	for (const bad of [['0.005', '90000'], ['$0.005', '0'], ['$0.005', '-1'], ['$0.005', '9e4'], ['$0', '90000'], ['$0.0000001', '90000']]) assert.throws(() => satsFor(bad[0], bad[1]), /price|rate/, bad.join(' '));
});

test('the live rate: Kraken\'s last trade, kept 60 seconds at most, and none rather than a guess', async () => {
	const clock = { now: START };
	const answers = { calls: 0, next: /** @type {() => Response} */ (() => Response.json({ error: [], result: { XXBTZUSD: { a: ['90001.00000', '1', '1.000'], b: ['90000.00000', '1', '1.000'], c: ['90000.50000', '0.01'] } } })) };
	/** @type {string[]} */
	const urls = [];
	const quote = createBtcQuote({ now: () => clock.now, fetch: /** @type {any} */ (async (/** @type {string} */ url) => ((answers.calls += 1), urls.push(url), answers.next())) });
	assert.deepEqual(await quote.rate(), { usdPerBtc: '90000.5', at: START.toISOString(), source: 'Kraken, XBT/USD, last trade' });
	// Asked together or again within the minute: one read.
	await Promise.all([quote.rate(), quote.rate()]);
	later({ clock }, QUOTE_SECONDS - 1);
	await quote.rate();
	assert.equal(answers.calls, 1);
	assert.deepEqual(urls, [KRAKEN_TICKER]);
	assert.equal(new URL(KRAKEN_TICKER).host, 'api.kraken.com');
	// After a minute it is read anew; an old rate is never used past it.
	later({ clock }, 1);
	answers.next = () => new Response('busy', { status: 503 });
	assert.equal(await quote.rate(), null);
	assert.equal(answers.calls, 2);
	// A failure is not hammered on …
	assert.equal(await quote.rate(), null);
	assert.equal(answers.calls, 2);
	// … and what is no rate is none: an error from Kraken, a rate out of this world, text.
	for (const bad of [() => Response.json({ error: ['EGeneral:Internal error'], result: {} }), () => Response.json({ error: [], result: { XXBTZUSD: { c: ['3.5', '1'] } } }), () => Response.json({ error: [], result: { XXBTZUSD: { c: [90000, '1'] } } }), () => new Response('<html>')]) {
		later({ clock }, QUOTE_RETRY_SECONDS);
		answers.next = bad;
		assert.equal(await quote.rate(), null);
	}
	later({ clock }, QUOTE_RETRY_SECONDS);
	answers.next = () => Response.json({ error: [], result: { XXBTZUSD: { c: ['91000', '1'] } } });
	assert.equal((await quote.rate())?.usdPerBtc, '91000');
});
