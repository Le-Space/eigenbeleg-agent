// SPDX-License-Identifier: AGPL-3.0-or-later
// Hedera as a building block: the Kontoauszug of an own account, read from a
// Mirror Node in memory, valued at the day's HBAR rate – a receipt, the fees
// of a topic's creation and its messages as the month's collective line, USDC
// in a section of its own. Accounts, tokens, amounts and rates are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fakeMirror, hederaTx } from '@le-space/chains/testing/hedera';

import { BLOCKS, RequestError, dataSources, describeBlocks, generate, parseRequest } from '../src/index.js';

const own = '0.0.700001';
const customer = '0.0.700004';
const topic = '0.0.700010';
const usdc = '0.0.429274'; // the testnet's USDC in @le-space/chains/hedera
const HBAR = 100_000_000;
const api = fakeMirror({
	txs: [
		hederaTx({ day: '2026-10-01', payer: customer, transfers: [[customer, -50 * HBAR], [own, 50 * HBAR]] }),
		hederaTx({ day: '2026-10-02', payer: own, name: 'CONSENSUSCREATETOPIC', fee: 1_000_000, entity: topic }),
		...[3, 4, 5].map((d) => hederaTx({ day: `2026-10-0${d}`, payer: own, name: 'CONSENSUSSUBMITMESSAGE', fee: 50_000, entity: topic })),
		hederaTx({ day: '2026-10-06', payer: customer, tokens: [[usdc, customer, -2_500_000], [usdc, own, 2_500_000]] })
	],
	accounts: { [own]: { hbar: 50 * HBAR - 1_150_000, tokens: { [usdc]: [2_500_000, 6] } } }
});
/** Made-up rates: 0.20 EUR per HBAR, 0.90 EUR per USDC on every day. */
const rates = { rateFor: async (/** @type {string} */ asset, /** @type {string} */ date) => (asset === 'HBAR' ? { rate: '0.2', source: `Testkurs ${date}`, date } : asset === 'USDC' ? { rate: '0.9', source: `Testkurs ${date}`, date } : null) };
const deps = { fetch: api.fetch, endpoints: { hedera: { api: api.url } }, rates, now: () => new Date('2026-11-06T10:00:00Z') };
const body = {
	chain: 'hedera',
	network: 'testnet',
	addresses: [own],
	period: { month: '2026-10' },
	format: 'json',
	document: 'kontoauszug',
	payer: { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' }
};

test('the block: HBAR and USDC on mainnet and testnet, fee and transfer, by account id, the Mirror Nodes among the data sources', () => {
	const [b] = describeBlocks({ hedera: BLOCKS.hedera });
	assert.deepEqual([b.chain, b.networks, b.kinds], ['hedera', ['mainnet', 'testnet'], ['fee', 'transfer']]);
	assert.deepEqual([b.consumption, b.defaultKinds, b.period], [undefined, undefined, undefined]);
	assert.ok(BLOCKS.hedera.isAddress(own) && BLOCKS.hedera.isAddress(`0x${'ab'.repeat(20)}`));
	assert.ok(!BLOCKS.hedera.isAddress('wolkenfabrik.near') && !BLOCKS.hedera.isAddress('0.0.0'));
	assert.deepEqual(dataSources().filter((s) => s.chain === 'hedera').map((s) => [s.origin, s.learns]), [
		['https://mainnet.mirrornode.hedera.com', 'addresses'],
		['https://testnet.mirrornode.hedera.com', 'addresses']
	]);
});

test('a Kontoauszug: HBAR and USDC reconciled, the fees of the topic and its messages on it', async () => {
	const out = await generate(parseRequest(body, { today: '2026-11-06' }), deps);
	const [ka] = out.summary.kontoauszuege;
	const hbar = ka.assets.find((/** @type {any} */ a) => a.asset === 'HBAR');
	const token = ka.assets.find((/** @type {any} */ a) => a.asset === 'USDC');
	// 50 received, less 0.01 for the topic and 3 × 0.0005 for its messages
	assert.deepEqual([hbar.opening, hbar.closing, hbar.reconciled], ['0', '49.9885', true]);
	assert.deepEqual([token.opening, token.closing, token.reconciled], ['0', '2.5', true]);
	assert.ok(out.statements[0].pdf);
	assert.ok(api.calls.length > 0 && api.calls.every((c) => c.startsWith(api.url)));
});

test('another chain\'s address is refused before anything is asked', () => {
	for (const bad of ['wolkenfabrik.near', '0.0', '1.2.3'])
		assert.throws(() => parseRequest({ ...body, addresses: [bad] }, { today: '2026-11-06' }), (e) => e instanceof RequestError);
});
