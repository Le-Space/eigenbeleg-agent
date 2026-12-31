// SPDX-License-Identifier: AGPL-3.0-or-later
// What the API answers a request without a payment: the 402's offers for every network it knows, every
// document and every route, from fixed inputs (made-up accounts and keys, a fixed clock and rate). offers.test.js
// compares it with what was recorded in fixtures/offers.json. Nothing goes to a network: the hosted facilitators
// and the Lightning node are stubs.
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { encodeInvoice, publicKeyOf, TEST_KEY } from '@eigenbeleg/ln-pay/testing';
import { DOICHAIN, receiveAddresses } from '@eigenbeleg/onchain-pay';
import { ed25519 } from '@noble/curves/ed25519.js';
import { base58 } from '@scure/base';

import { createApp } from '../../src/app.js';
import { memoryLightningStore } from '../../src/lightning.js';
import { memoryOrders, memoryPaymentStore } from '../../src/onchain.js';
import { createPaywall, createTestnetPaywall } from '../../src/paywall.js';
import { createStore } from '../../src/subscriptions.js';

const NOW = new Date('2026-11-06T10:00:00Z');
const HOST = 'eigenbeleg.example.org';
const sha256 = (/** @type {string | Uint8Array} */ b) => createHash('sha256').update(b).digest();
/** A made-up key, the same in every run. @param {string} what */
const secretOf = (what) => sha256(`made up, for the tests: ${what}`);
/** @param {string} what */
const nearKey = (what) => {
	const seed = secretOf(what);
	return `ed25519:${base58.encode(Uint8Array.from([...seed, ...ed25519.getPublicKey(seed)]))}`;
};

export const EVM = '0x1111111111111111111111111111111111111111';
/** The account key of BIP84's published test vector: anybody's, nobody's. */
export const ZPUB = 'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';
const relayer = { payTo: 'wolkenfabrik.near', relayerId: 'relayer.near', relayerKey: nearKey('near relayer'), payToEvm: EVM, evmRelayerKey: `0x${secretOf('evm relayer').toString('hex')}` };
const testnetNear = { payTo: 'wolkenfabrik.testnet', relayerId: 'relayer.testnet', relayerKey: nearKey('near testnet relayer') };

/** A hosted facilitator that supports one network and settles nothing. @param {string} network @param {string} [feePayer] */
export const facilitatorStub = (network, feePayer) => ({
	verify: async () => ({ isValid: false, invalidReason: 'not_here' }),
	settle: async () => ({ success: false, errorReason: 'not_here', transaction: '', network }),
	getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network, ...(feePayer ? { extra: { feePayer } } : {}) }], extensions: [], signers: {} })
});
export const hedera = () => ({ payTo: '0.0.1234', facilitator: facilitatorStub('hedera:mainnet', '0.0.10571514') });

/** A Lightning node whose invoices are the same in every run. */
function lightningNode() {
	let n = 0;
	return {
		nodeId: async () => publicKeyOf(TEST_KEY),
		createInvoice: async (/** @type {{ sats: bigint | number, descriptionHash: string, expirySeconds: number }} */ { sats, descriptionHash, expirySeconds }) => {
			const paymentHash = sha256(sha256(`preimage ${n++}`)).toString('hex');
			return { paymentHash, bolt11: encodeInvoice({ msat: BigInt(sats) * 1000n, timestamp: NOW.getTime() / 1000, paymentHash, descriptionHash, expiry: expirySeconds }) };
		}
	};
}

const LIVE = ['hedera:mainnet', 'near:mainnet', 'eip155:8453', 'eip155:314'];
const main = (/** @type {Record<string, any>} */ o) => ({ mode: 'x402', production: true, publicUrl: `https://${HOST}`, hedera: hedera(), ...relayer, ...o });
const dev = (/** @type {Record<string, any>} */ o) => ({ mode: 'x402', allowTestnet: true, networks: ['near:testnet'], ...testnetNear, ...o });

/** The settings of each API that is recorded. @type {Record<string, () => { main?: any, testnet?: any, headers?: Record<string, string> }>} */
export const CASES = {
	'the live networks': () => ({ main: main({ networks: LIVE }) }),
	'every mainnet network, another order': () => ({ main: main({ networks: ['eip155:1', 'eip155:314', 'eip155:8453', 'near:mainnet', 'hedera:mainnet'] }) }),
	'NEAR alone': () => ({ main: main({ networks: ['near:mainnet'] }) }),
	'Base alone': () => ({ main: main({ networks: ['eip155:8453'] }) }),
	'Ethereum alone': () => ({ main: main({ networks: ['eip155:1'] }) }),
	'Filecoin alone': () => ({ main: main({ networks: ['eip155:314'] }) }),
	'Hedera alone': () => ({ main: main({ networks: ['hedera:mainnet'] }) }),
	"Base through Coinbase's facilitator": () => ({ main: main({ networks: LIVE, cdp: { facilitator: facilitatorStub('eip155:8453') } }) }),
	'NEAR testnet, development': () => ({ main: dev({}) }),
	'prices of its own, development': () => ({ main: dev({ networks: ['near:testnet', 'eip155:314'], payToEvm: EVM, evmRelayerKey: relayer.evmRelayerKey, price: '$0.02', prices: { 'eip155:314': '$0.123456' }, subscriptionPrices: { 'near:testnet': '$0.2' }, timeoutSeconds: 120 }) }),
	'DOI, one address': () => ({ main: dev({ onchain: { offered: true, network: DOICHAIN, xpub: undefined, payTo: receiveAddresses(DOICHAIN, ZPUB)(9), store: memoryPaymentStore(), now: () => NOW } }) }),
	'DOI, an address per order': () => ({ main: dev({ onchain: { offered: true, network: DOICHAIN, xpub: ZPUB, orders: memoryOrders(), store: memoryPaymentStore(), now: () => NOW } }), headers: { 'x-eigenbeleg-order': 'doichain' } }),
	'Bitcoin over Lightning': () => ({ main: dev({ lightning: { receiver: lightningNode(), payTo: publicKeyOf(TEST_KEY), store: memoryLightningStore(), quote: { rate: async () => ({ usdPerBtc: '90000.5', at: NOW.toISOString(), source: 'made up' }) }, publicUrl: `http://${HOST}`, now: () => NOW } }) }),
	'the test route': () => ({ main: main({ networks: ['hedera:mainnet'] }), testnet: { ...testnetNear, hedera: { payTo: '0.0.1234', hbarPerUsd: '12.5', facilitator: facilitatorStub('hedera:testnet', '0.0.7162784') } } })
};

const job = { chain: 'near', network: 'mainnet', addresses: ['relay.aurora'], period: { from: '2026-11-01', to: '2026-11-01' }, payer: { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' } };
const monthly = { chain: 'near', network: 'mainnet', addresses: ['relay.aurora'], payer: job.payer, email: 'belege@example.org' };
const DOCUMENTS = ['eigenbelege', 'kontoauszug', 'beide'];
/** One order's document; both together come as JSON only. @param {string} document */
const asked = (document) => ({ document, ...(document === 'beide' ? { format: 'json' } : {}) });

/** The requests each case is asked: every document on every kind of route. @param {boolean} testnet */
export const requestsOf = (testnet) =>
	testnet
		? DOCUMENTS.map((document) => ({ path: '/testnet/eigenbeleg', body: { ...job, network: 'testnet', addresses: ['wolkenfabrik.testnet'], ...asked(document) } }))
		: [
				{ path: '/eigenbeleg', body: job },
				...DOCUMENTS.map((document) => ({ path: '/eigenbeleg', body: { ...job, ...asked(document) } })),
				...['/eigenbeleg/subscribe', '/eigenbeleg/subscribe/1', '/eigenbeleg/subscribe/7'].flatMap((path) => [{ path, body: monthly }, ...DOCUMENTS.map((document) => ({ path, body: { ...monthly, document } }))])
			];

/**
 * One request, under the instance's public host name, so nothing in the answer depends on the port.
 * @param {number} port @param {string} path @param {{ method?: string, body?: unknown, headers?: Record<string, string> }} [o]
 * @returns {Promise<{ status: number, headers: Record<string, any>, text: string }>}
 */
export const ask = (port, path, { method = 'POST', body, headers = {} } = {}) =>
	new Promise((resolve, reject) => {
		const req = http.request({ host: '127.0.0.1', port, path, method, headers: { host: HOST, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers } }, (res) => {
			const chunks = /** @type {Buffer[]} */ ([]);
			res.on('data', (c) => chunks.push(c));
			res.on('end', () => resolve({ status: Number(res.statusCode), headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
		});
		req.on('error', reject);
		req.end(body === undefined ? undefined : JSON.stringify(body));
	});

/**
 * The API of a case behind a local server.
 * @template T
 * @param {ReturnType<(typeof CASES)[string]>} settings
 * @param {(port: number, paywalls: { paywall: any, testnet: any }) => Promise<T>} run
 */
export async function withApi(settings, run) {
	const dir = await mkdtemp(join(tmpdir(), 'eigenbeleg-offers-'));
	const paywall = await createPaywall({ log: () => {}, ...settings.main });
	const testnet = settings.testnet ? await createTestnetPaywall({ log: () => {}, ...settings.testnet }) : null;
	const server = createApp({ paywall, testnet, log: () => {}, web: null, publicUrl: `https://${HOST}`, subscriptions: createStore({ dir, key: 'test-only-subscription-key-0123' }), mailer: { send: async () => {} } }).listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	try {
		return await run(/** @type {any} */ (server.address()).port, { paywall, testnet });
	} finally {
		server.close();
		await rm(dir, { recursive: true, force: true });
	}
}

/**
 * Per case and request the 402's offers in full; of the rest of the 402 (resource, extensions, error) its hash.
 * @returns {Promise<Record<string, Record<string, { status: number, accepts: any[], rest: string }>>>}
 */
export async function recordOffers() {
	/** @type {Record<string, Record<string, any>>} */
	const recorded = {};
	for (const [name, settings] of Object.entries(CASES)) {
		const s = settings();
		recorded[name] = await withApi(s, async (port) => {
			/** @type {Record<string, any>} */
			const answers = {};
			for (const { path, body } of requestsOf(Boolean(s.testnet))) {
				const r = await ask(port, path, { body, headers: s.headers });
				const { accepts, ...rest } = JSON.parse(Buffer.from(String(r.headers['payment-required'] ?? ''), 'base64').toString('utf8') || '{}');
				answers[`${path} ${/** @type {any} */ (body).document ?? '(no document)'}`] = { status: r.status, accepts, rest: sha256(JSON.stringify(rest)).toString('hex') };
			}
			return answers;
		});
	}
	return recorded;
}
