// SPDX-License-Identifier: AGPL-3.0-or-later
// Nym's Nyx as a building block: the Kontoauszug of an own address, read from
// a fake Nyx node handed in as fetch, valued at the day's NYM rate – NYM
// received and sent, its fee an entry of its own, NYX received without a
// rate. Addresses, amounts and rates are made up (@le-space/chains/testing/nyx).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { NYX_SAMPLE, fakeNyxFetch } from '@le-space/chains/testing/nyx';

import { BLOCKS, RequestError, dataSources, describeBlocks, generate, parseRequest } from '../src/index.js';

const own = NYX_SAMPLE.wallet;
const node = fakeNyxFetch();
/** Made-up rates: 0.05 EUR per NYM on every day; NYX has none. */
const rates = { rateFor: async (/** @type {string} */ asset, /** @type {string} */ date) => (asset === 'NYM' ? { rate: '0.05', source: `Testkurs ${date}`, date } : null) };
const deps = { fetch: node.fetch, endpoints: { nyx: node.endpoints }, rates, now: () => new Date('2026-10-06T10:00:00Z') };
const body = {
	chain: 'nyx',
	network: 'mainnet',
	addresses: [own],
	period: { month: '2026-09' },
	format: 'json',
	document: 'kontoauszug',
	payer: { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' }
};

test('the block: NYM and NYX on mainnet, fee and transfer, by n1… address, Nym’s node and Nodes Guru among the data sources', () => {
	const [b] = describeBlocks({ nyx: BLOCKS.nyx });
	assert.deepEqual([b.chain, b.networks, b.kinds, b.assets], ['nyx', ['mainnet'], ['fee', 'transfer'], ['NYM', 'NYX']]);
	assert.deepEqual([b.consumption, b.defaultKinds, b.period], [undefined, undefined, undefined]);
	assert.ok(BLOCKS.nyx.isAddress(own));
	assert.ok(!BLOCKS.nyx.isAddress('wolkenfabrik.near') && !BLOCKS.nyx.isAddress('n1notreal') && !BLOCKS.nyx.isAddress(`0x${'ab'.repeat(20)}`));
	assert.deepEqual(
		dataSources().filter((s) => s.chain === 'nyx').map((s) => [s.origin, s.learns]),
		[
			['https://rpc.nymtech.net', 'addresses'],
			['https://api.nymtech.net', 'addresses'],
			['https://rpc.nyx.nodes.guru', 'addresses'],
			['https://api.nyx.nodes.guru', 'addresses']
		]
	);
});

test('a Kontoauszug: NYM and NYX reconciled, the fee on it, NYX without a rate', async () => {
	const out = await generate(parseRequest(body, { today: '2026-10-06' }), deps);
	const [ka] = out.summary.kontoauszuege;
	const nym = ka.assets.find((/** @type {any} */ a) => a.asset === 'NYM');
	const nyx = ka.assets.find((/** @type {any} */ a) => a.asset === 'NYX');
	// 250 received, 12.5 sent and its fee of 0.005
	assert.deepEqual([nym.opening, nym.closing, nym.reconciled], ['0', '237.495', true]);
	assert.deepEqual([nyx.opening, nyx.closing, nyx.reconciled], ['0', '2', true]);
	assert.ok(out.statements[0].pdf);
	const csv = JSON.stringify(out.summary);
	assert.doesNotMatch(csv, /NaN|undefined EUR/);
});

test('another chain’s address is refused before anything is asked', () => {
	for (const bad of ['wolkenfabrik.near', '0.0.700001', `0x${'ab'.repeat(20)}`, 'akash1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu'])
		assert.throws(() => parseRequest({ ...body, addresses: [bad] }, { today: '2026-10-06' }), (e) => e instanceof RequestError);
	assert.throws(() => parseRequest({ ...body, network: 'testnet' }, { today: '2026-10-06' }), (e) => e instanceof RequestError);
});
