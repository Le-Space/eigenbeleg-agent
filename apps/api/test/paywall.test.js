// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';

import express from 'express';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { createPaywall, NETWORKS, toUnits, USDFC } from '../src/paywall.js';

test('x402 on Base and Ethereum: the 402 offers USDC on each, with its own price; this server is the facilitator', async () => {
	const key = generatePrivateKey();
	const payTo = '0x1111111111111111111111111111111111111111';
	const pw = await createPaywall({ mode: 'x402', networks: ['eip155:8453', 'eip155:1'], payToEvm: payTo, evmRelayerKey: key });
	assert.equal(pw.info.mode, 'x402');
	const accepts = /** @type {any[]} */ (pw.info.accepts);
	// The price follows the document; `price` is the default document's (eigenbelege), "beide" the sum.
	assert.deepEqual(
		accepts.map((a) => [a.network, a.name, a.price, a.prices, a.payTo, a.relayer, a.gasless]),
		[
			['eip155:8453', 'Base', '$0.005', { eigenbelege: '$0.005', kontoauszug: '$0.10', beide: '$0.105' }, payTo, privateKeyToAccount(key).address, true],
			['eip155:1', 'Ethereum', '$0.10', { eigenbelege: '$0.10', kontoauszug: '$1.00', beide: '$1.10' }, payTo, privateKeyToAccount(key).address, true]
		]
	);
	// A year on the plain route at twelve times the price (kontoauszug by default); 1 to 12 months on the route per months, at months × the price.
	assert.deepEqual(/** @type {any} */ (pw.info).subscription.accepts, [
		{ network: 'eip155:8453', price: '$1.20', prices: { eigenbelege: '$0.06', kontoauszug: '$1.20', beide: '$1.26' } },
		{ network: 'eip155:1', price: '$12.00', prices: { eigenbelege: '$1.20', kontoauszug: '$12.00', beide: '$13.20' } }
	]);
	assert.equal(/** @type {any} */ (pw.info).subscription.perMonths.months, '1 to 12');
	assert.ok(!JSON.stringify(pw.info).includes(key.slice(2, 20)), 'the relayer key is in no answer');

	const app = express();
	app.post(['/eigenbeleg', '/eigenbeleg/subscribe', '/eigenbeleg/subscribe/:months'], express.json(), /** @type {any} */ (pw.middleware), (_req, res) => res.json({ ok: true }));
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	try {
		const { port } = /** @type {any} */ (server.address());
		/** The amounts a 402 asks on Base and Ethereum. @param {string} path @param {object} body */
		const asked = async (path, body) => {
			const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
			assert.equal(r.status, 402);
			const required = JSON.parse(Buffer.from(r.headers.get('payment-required') ?? '', 'base64').toString());
			return required.accepts.map((/** @type {any} */ a) => [a.scheme, a.network, a.asset, a.amount, a.payTo]);
		};
		assert.deepEqual(await asked('/eigenbeleg', {}), [
			['exact', 'eip155:8453', '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', '5000', payTo],
			['exact', 'eip155:1', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', '100000', payTo]
		]);
		const amounts = async (/** @type {string} */ path, /** @type {object} */ body) => (await asked(path, body)).map((/** @type {any[]} */ a) => a[3]);
		assert.deepEqual(await amounts('/eigenbeleg', { document: 'eigenbelege' }), ['5000', '100000']);
		assert.deepEqual(await amounts('/eigenbeleg', { document: 'kontoauszug' }), ['100000', '1000000']);
		assert.deepEqual(await amounts('/eigenbeleg', { document: 'beide' }), ['105000', '1100000']);
		// The subscription: kontoauszug unless the body says otherwise.
		assert.deepEqual(await amounts('/eigenbeleg/subscribe', {}), ['1200000', '12000000']);
		assert.deepEqual(await amounts('/eigenbeleg/subscribe', { document: 'eigenbelege' }), ['60000', '1200000']);
		assert.deepEqual(await amounts('/eigenbeleg/subscribe/3', { document: 'beide' }), ['315000', '3300000']);
	} finally {
		server.close();
	}
});

test('USDFC on Filecoin (#166): the 402 asks USDFC by EIP-3009, its 18 decimals and EIP-712 domain, at the dollar price', async () => {
	const payTo = '0x1111111111111111111111111111111111111111';
	const pw = await createPaywall({ mode: 'x402', networks: ['eip155:314', 'eip155:8453'], payToEvm: payTo, evmRelayerKey: generatePrivateKey() });
	assert.deepEqual(/** @type {any[]} */ (pw.info.accepts).map((a) => [a.network, a.name, a.asset, a.price]), [
		['eip155:314', 'Filecoin', 'USDFC (FEVM ERC-20, EIP-3009)', '$0.005'],
		['eip155:8453', 'Base', 'USDC (ERC-20, EIP-3009)', '$0.005']
	]);
	const app = express();
	app.post(['/eigenbeleg', '/eigenbeleg/subscribe', '/eigenbeleg/subscribe/:months'], express.json(), /** @type {any} */ (pw.middleware), (_req, res) => res.json({ ok: true }));
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	try {
		const { port } = /** @type {any} */ (server.address());
		const r = await fetch(`http://127.0.0.1:${port}/eigenbeleg`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ document: 'beide' }) });
		assert.equal(r.status, 402);
		const [fil, base] = JSON.parse(Buffer.from(r.headers.get('payment-required') ?? '', 'base64').toString()).accepts;
		assert.deepEqual([fil.scheme, fil.network, fil.asset, fil.amount, fil.payTo, fil.extra.name, fil.extra.version], ['exact', 'eip155:314', USDFC.address, '105000000000000000', payTo, 'USD for Filecoin Community', '1']);
		// Base keeps x402's own USDC.
		assert.deepEqual([base.asset, base.amount], ['0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', '105000']);
	} finally {
		server.close();
	}
	assert.equal(toUnits('0.005', 18), '5000000000000000');
	assert.equal(toUnits('12', 6), '12000000');
	assert.throws(() => toUnits('1e-3', 18), /not a decimal/);
});

test('settings are checked before anything listens', async () => {
	await assert.rejects(createPaywall({ mode: 'x402', networks: ['eip155:10'] }), /unknown network eip155:10/);
	await assert.rejects(createPaywall({ mode: 'x402', networks: ['eip155:8453'] }), /PAY_TO_EVM/);
	await assert.rejects(createPaywall({ mode: 'x402', networks: ['eip155:8453'], payToEvm: '0x1111111111111111111111111111111111111111', evmRelayerKey: 'abc' }), /EVM_RELAYER_KEY/);
	await assert.rejects(createPaywall({ mode: 'near', networks: ['near:mainnet'] }), /PAY_TO/);
	await assert.rejects(createPaywall({ mode: /** @type {any} */ ('stripe') }), /unknown PAYWALL/);
	assert.deepEqual(Object.keys(NETWORKS), ['near:mainnet', 'near:testnet', 'eip155:8453', 'eip155:1', 'eip155:314', 'hedera:mainnet']);
	await assert.rejects(createPaywall({ mode: 'x402', networks: ['hedera:mainnet'] }), /HEDERA_PAY_TO/);
	await assert.rejects(createPaywall({ mode: 'x402', networks: ['hedera:mainnet'], hedera: { payTo: '0.0.1234', facilitatorUrl: 'https://api.testnet.blocky402.com' } }), /mainnet facilitator/);
	await assert.rejects(createPaywall({ mode: 'x402', networks: ['hedera:mainnet'], hedera: { payTo: '0.0.1234', facilitatorUrl: 'http://facilitator.example.com' } }), /mainnet facilitator/);
});

test('Hedera mainnet on the main route: USDC only, settled by the hosted facilitator; the ledger hears of it without the payer', async () => {
	const { HEDERA_MAINNET_FACILITATOR } = await import('../src/paywall.js');
	/** What Blocky402's mainnet answers at GET /supported; it settles nothing here. */
	const settled = [];
	const facilitator = {
		verify: async () => ({ isValid: true, payer: '0.0.5678' }),
		settle: async (/** @type {any} */ p, /** @type {any} */ r) => (settled.push(r), { success: true, transaction: '0.0.10571514@1796472000.000000001', network: 'hedera:mainnet', payer: '0.0.5678' }),
		getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'hedera:mainnet', extra: { feePayer: '0.0.10571514' } }], extensions: [], signers: { 'hedera:*': ['0.0.10571514'] } })
	};
	const sales = [];
	const pw = await createPaywall({ mode: 'x402', production: true, networks: ['hedera:mainnet'], hedera: { payTo: '0.0.1234', facilitator, onSettled: (s) => sales.push(s) } });
	assert.deepEqual(/** @type {any} */ (pw.info.accepts).map((/** @type {any} */ a) => [a.network, a.asset, a.price, a.prices.beide, a.payTo, a.facilitator, a.relayer]), [
		['hedera:mainnet', 'USDC (HTS token 0.0.456858)', '$0.005', '$0.105', '0.0.1234', HEDERA_MAINNET_FACILITATOR, undefined]
	]);
	const app = express();
	app.post('/eigenbeleg', express.json(), /** @type {any} */ (pw.middleware), (_req, res) => res.json({ ok: true }));
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	try {
		const { port } = /** @type {any} */ (server.address());
		const post = (/** @type {object} */ body, headers = {}) => fetch(`http://127.0.0.1:${port}/eigenbeleg`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
		const required = (/** @type {Response} */ r) => JSON.parse(Buffer.from(r.headers.get('payment-required') ?? '', 'base64').toString());
		const unpaid = await post({ document: 'kontoauszug' });
		assert.equal(unpaid.status, 402);
		// USDC only, no HBAR; the offer names the facilitator's fee payer.
		assert.deepEqual(required(unpaid).accepts.map((/** @type {any} */ a) => [a.scheme, a.network, a.asset, a.amount, a.payTo, a.extra.feePayer]), [['exact', 'hedera:mainnet', '0.0.456858', '100000', '0.0.1234', '0.0.10571514']]);
		const offer = required(unpaid).accepts[0];
		const paid = await post({ document: 'kontoauszug' }, { 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify({ x402Version: 2, resource: required(unpaid).resource, accepted: offer, payload: { transaction: 'AAAA' } })).toString('base64') });
		assert.equal(paid.status, 200);
		assert.deepEqual(settled.map((r) => [r.asset, r.amount, r.payTo]), [['0.0.456858', '100000', '0.0.1234']]);
		await new Promise((r) => setTimeout(r, 10));
		assert.deepEqual(sales, [{ tx: '0.0.10571514@1796472000.000000001', asset: '0.0.456858', amount: '100000', what: 'documents', usd: '0.1' }]);
	} finally {
		server.close();
	}
});

test('the test route\'s paywall: near:testnet only, testnet accounts only, off without TESTNET_PAY_TO', async () => {
	const { createTestnetPaywall, TESTNET_ROUTE } = await import('../src/paywall.js');
	const { KeyPair } = await import('@near-js/crypto');
	const relayerKey = KeyPair.fromRandom('ed25519').toString();
	assert.equal(await createTestnetPaywall({}), null, 'off');
	await assert.rejects(createTestnetPaywall({ payTo: 'wolkenfabrik.near', relayerId: 'relayer.testnet', relayerKey }), /TESTNET_PAY_TO must be a NEAR testnet account/);
	await assert.rejects(createTestnetPaywall({ payTo: 'wolkenfabrik.testnet', relayerId: 'relayer.near', relayerKey }), /TESTNET_RELAYER_ACCOUNT_ID/);
	await assert.rejects(createTestnetPaywall({ payTo: 'wolkenfabrik.testnet', relayerId: 'relayer.testnet', relayerKey, rpcUrl: 'https://rpc.mainnet.near.org' }), /testnet RPC/);
	const pw = await createTestnetPaywall({ payTo: 'wolkenfabrik.testnet', relayerId: 'relayer.testnet', relayerKey });
	assert.ok(pw?.middleware);
	assert.equal(TESTNET_ROUTE, 'POST /testnet/eigenbeleg');
	assert.deepEqual(pw?.info.accepts.map((/** @type {any} */ a) => [a.network, a.price, a.payTo, a.relayer]), [['near:testnet', '$0.005', 'wolkenfabrik.testnet', 'relayer.testnet']]);
	assert.ok(!JSON.stringify(pw?.info).includes(relayerKey.slice(8, 30)), 'the key is in no answer');
});

test('the test route on Hedera testnet: USDC and, at a fixed test rate, HBAR; the facilitator pays the fee', async () => {
	const { createTestnetPaywall, tinybarsFor, HEDERA_TESTNET_FACILITATOR } = await import('../src/paywall.js');
	assert.equal(tinybarsFor('$0.005', '10'), '5000000');
	assert.equal(tinybarsFor('$0.105', '12.5'), '131250000');
	assert.throws(() => tinybarsFor('$1', '0'), /TESTNET_HEDERA_HBAR_PER_USD/);
	assert.throws(() => tinybarsFor('$1', '1e3'), /TESTNET_HEDERA_HBAR_PER_USD/);
	assert.equal(await createTestnetPaywall({ hedera: {} }), null, 'off without a recipient');
	await assert.rejects(createTestnetPaywall({ hedera: { payTo: '0x1111111111111111111111111111111111111111' } }), /TESTNET_HEDERA_PAY_TO must be a Hedera account id/);
	await assert.rejects(createTestnetPaywall({ hedera: { payTo: '0.0.1234', facilitatorUrl: 'https://api.blocky402.com' } }), /testnet facilitator/);
	await assert.rejects(createTestnetPaywall({ hedera: { payTo: '0.0.1234', hbarPerUsd: 'ten' } }), /TESTNET_HEDERA_HBAR_PER_USD/);

	/** What Blocky402's testnet answers at GET /supported, cut to Hedera; it settles nothing here. */
	const settled = [];
	const facilitator = {
		verify: async () => ({ isValid: true, payer: '0.0.5678' }),
		settle: async (/** @type {any} */ p, /** @type {any} */ r) => (settled.push(r), { success: true, transaction: '0.0.7162784@1796472000.000000001', network: 'hedera:testnet', payer: '0.0.5678' }),
		getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'hedera:testnet', extra: { feePayer: '0.0.7162784' } }], extensions: [], signers: { 'hedera:*': ['0.0.7162784'] } })
	};
	const sales = [];
	const pw = await createTestnetPaywall({ hedera: { payTo: '0.0.1234', hbarPerUsd: '10', facilitator, onSettled: (s) => sales.push(s) } });
	assert.deepEqual(/** @type {any} */ (pw?.info.accepts).map((/** @type {any} */ a) => [a.network, a.asset, a.price, a.prices.beide, a.payTo, a.facilitator]), [
		['hedera:testnet', 'USDC (HTS token 0.0.429274, testnet)', '$0.005', '$0.105', '0.0.1234', HEDERA_TESTNET_FACILITATOR],
		['hedera:testnet', 'HBAR (testnet, asset 0.0.0; amounts in tinybars)', '0.05 HBAR', '1.05 HBAR', '0.0.1234', HEDERA_TESTNET_FACILITATOR]
	]);

	const app = express();
	app.post('/testnet/eigenbeleg', express.json(), /** @type {any} */ (pw?.middleware), (_req, res) => res.json({ ok: true }));
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	try {
		const { port } = /** @type {any} */ (server.address());
		const post = (/** @type {object} */ body, headers = {}) => fetch(`http://127.0.0.1:${port}/testnet/eigenbeleg`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
		const required = (/** @type {Response} */ r) => JSON.parse(Buffer.from(r.headers.get('payment-required') ?? '', 'base64').toString());
		const unpaid = await post({ document: 'kontoauszug' });
		assert.equal(unpaid.status, 402);
		// The price follows the document; every offer names the facilitator's fee payer.
		assert.deepEqual(required(unpaid).accepts.map((/** @type {any} */ a) => [a.scheme, a.network, a.asset, a.amount, a.payTo, a.extra.feePayer]), [
			['exact', 'hedera:testnet', '0.0.429274', '100000', '0.0.1234', '0.0.7162784'],
			['exact', 'hedera:testnet', '0.0.0', '100000000', '0.0.1234', '0.0.7162784']
		]);
		// Paid in HBAR: the facilitator settles exactly that offer.
		const hbar = required(unpaid).accepts[1];
		const paid = await post({ document: 'kontoauszug' }, { 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify({ x402Version: 2, resource: required(unpaid).resource, accepted: hbar, payload: { transaction: 'AAAA' } })).toString('base64') });
		assert.equal(paid.status, 200);
		assert.deepEqual(settled.map((r) => [r.asset, r.amount, r.payTo]), [['0.0.0', '100000000', '0.0.1234']]);
		assert.match(JSON.parse(Buffer.from(paid.headers.get('payment-response') ?? '', 'base64').toString()).transaction, /^0\.0\.7162784@/);
		// The ledger hears of the sale once, with the payment's transaction; an unpaid request tells it nothing.
		await new Promise((r) => setTimeout(r, 10));
		assert.deepEqual(sales, [{ tx: '0.0.7162784@1796472000.000000001', asset: '0.0.0', amount: '100000000', counterparty: '0.0.5678', what: 'documents of testnet addresses (test route)', usd: '0.1' }]);
	} finally {
		server.close();
	}
});
