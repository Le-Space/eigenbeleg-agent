// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { paymentMiddleware, x402ResourceServer } from '@x402/express';
import { ExactNearScheme } from '@x402/near/exact/server';
import { fixedRates } from '@le-space/eigenbeleg';

import { createSalesNotices, paymentOf } from '../src/sales-notices.js';
import { createApp } from '../src/app.js';
import { recordedNear } from '../../agent/src/recorded.js';

/** Made-up only. */
const job = {
	chain: 'near',
	network: 'mainnet',
	addresses: ['relay.aurora'],
	period: { from: '2026-11-01', to: '2026-11-01' },
	payer: { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' },
	number: 'EB-2026-042',
	email: undefined,
	includeKinds: ['fee', 'storage']
};
/** Everything a notice must never carry. */
const CUSTOMER = ['relay.aurora', 'Wolkenfabrik', 'Musterstraße', 'Beispielstadt', 'EB-2026-042', '2026-11-01', '127.0.0.1', 'agent.testnet', 'TXHASH'];

test('a sale is told at once, previews are counted and told once the day is over, with no customer data', () => {
	/** @type {import('../src/notify.js').Notice[]} */
	const sent = [];
	let clock = new Date('2026-12-24T10:00:00Z');
	const s = createSalesNotices({ notify: async (n) => void sent.push(n), instance: 'confidential', now: () => clock });
	s.sale({ route: 'documents', chain: 'near', network: 'mainnet', document: 'kontoauszug', payNetwork: 'hedera:mainnet', paid: '$0.10' });
	assert.equal(sent.length, 1);
	assert.match(sent[0].telegram ?? '', /💶 Eigenbeleg: Verkauf\nkontoauszug · near mainnet\n\$0\.10 auf hedera:mainnet · vertrauliche API \(TEE\)/);
	assert.equal(sent[0].quiet, true, 'not named in the server log');
	s.sale({ route: 'subscription', chain: 'filecoin', network: 'mainnet', document: 'kontoauszug', months: 3, payNetwork: 'eip155:8453', paid: '$0.30' });
	assert.match(sent[1].subject, /Abo, 3 Monat\(e\), kontoauszug/);
	s.preview({ chain: 'near', network: 'mainnet' });
	s.preview({ chain: 'near', network: 'mainnet' });
	s.preview({ chain: 'akash', network: 'mainnet' });
	assert.deepEqual(s.peek(), { day: '2026-12-24', previews: { 'near mainnet': 2, 'akash mainnet': 1 }, sales: 2 });
	assert.equal(s.digest(), false, 'the day is not over');
	clock = new Date('2026-12-25T00:10:00Z');
	assert.equal(s.digest(), true);
	assert.match(sent[2].telegram ?? '', /📊 Eigenbeleg: 2026-12-24 · vertrauliche API \(TEE\)\nVorschauen: 3\nnear mainnet: 2\nakash mainnet: 1\nVerkäufe: 2/);
	assert.equal(s.digest(), false, 'told once');
	clock = new Date('2026-12-27T08:00:00Z');
	assert.equal(s.digest(), false, 'a quiet day says nothing');
	assert.throws(() => createSalesNotices({ notify: async () => {}, instance: 'tee' }), /SALES_INSTANCE/);
});

test('what a payment paid, from the payer\'s accepted offer', () => {
	const header = (/** @type {object} */ accepted) => Buffer.from(JSON.stringify({ x402Version: 2, accepted, payload: {} })).toString('base64');
	assert.deepEqual(paymentOf(header({ network: 'near:mainnet', amount: '5000' })), { network: 'near:mainnet', paid: '$0.005' });
	assert.deepEqual(paymentOf(header({ network: 'eip155:8453', amount: '105000' })), { network: 'eip155:8453', paid: '$0.105' });
	assert.deepEqual(paymentOf(header({ network: 'eip155:314', amount: '100000000000000000' })), { network: 'eip155:314', paid: '$0.1' });
	assert.deepEqual(paymentOf(header({ network: 'hedera:testnet', asset: '0.0.0', amount: '5000000' })), { network: 'hedera:testnet', paid: '0.05 HBAR' });
	assert.equal(paymentOf(undefined), null);
	assert.equal(paymentOf('not json'), null);
});

test('in the app: a settled request is told, an unpaid one is not, a preview is counted; nothing of the customer goes out', async () => {
	const raw = JSON.parse(await readFile(new URL('../../../packages/pipeline/test/fixtures/relay-aurora-2026-11-01.json', import.meta.url), 'utf8'));
	const deps = { fetch: recordedNear(raw), rates: fixedRates({ NEAR: '2' }), now: () => new Date('2026-11-06T10:00:00Z') };
	const facilitator = {
		verify: async () => ({ isValid: true, payer: 'agent.testnet' }),
		settle: async () => ({ success: true, transaction: 'TXHASH', network: 'near:testnet', payer: 'agent.testnet' }),
		getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'near:testnet' }], extensions: [], signers: {} })
	};
	const server = new x402ResourceServer(/** @type {any} */ (facilitator)).register('near:testnet', new ExactNearScheme());
	const middleware = paymentMiddleware(/** @type {any} */ ({ 'POST /eigenbeleg': { accepts: [{ scheme: 'exact', price: '$0.10', network: 'near:testnet', payTo: 'eigenbeleg.testnet', maxTimeoutSeconds: 120 }], description: 'Eigenbeleg' } }), server);
	/** @type {import('../src/notify.js').Notice[]} */
	const sent = [];
	const sales = createSalesNotices({ notify: async (n) => void sent.push(n) });
	const app = createApp({ paywall: { middleware, info: { mode: 'near' } }, deps, log: () => {}, web: null, sales });
	const listener = app.listen(0, '127.0.0.1');
	await new Promise((r) => listener.once('listening', r));
	const base = `http://127.0.0.1:${/** @type {any} */ (listener.address()).port}`;
	const post = (/** @type {string} */ path, /** @type {object} */ body, headers = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
	try {
		const unpaid = await post('/eigenbeleg', job);
		assert.equal(unpaid.status, 402);
		const required = JSON.parse(Buffer.from(unpaid.headers.get('payment-required') ?? '', 'base64').toString());
		const payment = Buffer.from(JSON.stringify({ x402Version: 2, resource: required.resource, accepted: required.accepts[0], payload: { signedDelegateAction: 'AAAA' } })).toString('base64');
		const paidRes = await post('/eigenbeleg', job, { 'PAYMENT-SIGNATURE': payment });
		assert.equal(paidRes.status, 200);
		await paidRes.arrayBuffer();
		const { payer, ...previewJob } = job;
		const preview = await post('/eigenbeleg/preview', previewJob);
		assert.equal(preview.status, 200);
		await new Promise((r) => setTimeout(r, 20));
		assert.equal(sent.length, 1, 'the unpaid 402 was not told; the paid one was');
		assert.match(sent[0].telegram ?? '', /eigenbelege · near mainnet\n\$0\.1 auf near:testnet · normale API/);
		assert.deepEqual(sales.peek().previews, { 'near mainnet': 1 });
		const all = JSON.stringify(sent);
		for (const c of CUSTOMER) assert.ok(!all.includes(c), `no ${c} in a notice`);
	} finally {
		listener.close();
	}
});
