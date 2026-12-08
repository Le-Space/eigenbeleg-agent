// SPDX-License-Identifier: AGPL-3.0-or-later
// Solana as a building block: the Kontoauszug of an own wallet, read from a
// JSON-RPC node in memory, valued at the day's rates – SOL received, its
// fees, EURC received in a section of its own; a token the wallet only
// received left out unless the request names its mint. Addresses, mints,
// amounts and rates are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fakeAddress, fakeSolana, solanaTx } from '@le-space/chains/testing/solana';

import { BLOCKS, RequestError, dataSources, describeBlocks, generate, parseRequest } from '../src/index.js';

const own = fakeAddress('wolkenfabrik');
const customer = fakeAddress('stromwerk');
const eurc = 'HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr'; // EURC's mint in @le-space/chains/solana
const airdrop = fakeAddress('airdrop-mint');
const ownEurc = fakeAddress('wolkenfabrik-eurc');
const ownAirdrop = fakeAddress('wolkenfabrik-airdrop');
const SOL = 1_000_000_000;
const node = fakeSolana({
	txs: [
		solanaTx({ day: '2026-10-01', payer: customer, sol: [[customer, -2 * SOL], [own, 2 * SOL]] }),
		solanaTx({ day: '2026-10-02', payer: own, sol: [[own, -SOL / 10], [customer, SOL / 10]] }),
		solanaTx({ day: '2026-10-03', payer: customer, tokens: [{ mint: eurc, account: ownEurc, owner: own, pre: 0, post: 25_000_000 }] }),
		solanaTx({ day: '2026-10-04', payer: customer, tokens: [{ mint: airdrop, account: ownAirdrop, owner: own, pre: 0, post: 1_000, decimals: 2 }] })
	],
	balances: { [own]: 2 * SOL - SOL / 10 - 5000 },
	tokenAccounts: [
		{ owner: own, address: ownEurc, mint: eurc, amount: 25_000_000 },
		{ owner: own, address: ownAirdrop, mint: airdrop, amount: 1_000, decimals: 2 }
	]
});
/** Made-up rates: 100 EUR per SOL, 1 EUR per EURC on every day. */
const rates = { rateFor: async (/** @type {string} */ asset, /** @type {string} */ date) => (asset === 'SOL' ? { rate: '100', source: `Testkurs ${date}`, date } : asset === 'EURC' ? { rate: '1', source: `Testkurs ${date}`, date } : null) };
const deps = { fetch: node.fetch, endpoints: { solana: { rpc: node.url } }, rates, now: () => new Date('2026-11-06T10:00:00Z') };
const body = {
	chain: 'solana',
	network: 'mainnet',
	addresses: [own],
	period: { month: '2026-10' },
	format: 'json',
	document: 'kontoauszug',
	payer: { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' }
};

test('the block: SOL and SPL tokens on mainnet, fee and transfer, by address, the public node among the data sources', () => {
	const [b] = describeBlocks({ solana: BLOCKS.solana });
	assert.deepEqual([b.chain, b.networks, b.kinds], ['solana', ['mainnet'], ['fee', 'transfer']]);
	assert.deepEqual([b.consumption, b.defaultKinds, b.period], [undefined, undefined, undefined]);
	assert.ok(BLOCKS.solana.isAddress(own) && BLOCKS.solana.isAddress(eurc));
	assert.ok(!BLOCKS.solana.isAddress('wolkenfabrik.near') && !BLOCKS.solana.isAddress(`0x${'ab'.repeat(20)}`));
	assert.deepEqual(dataSources().filter((s) => s.chain === 'solana').map((s) => [s.origin, s.learns]), [['https://api.mainnet-beta.solana.com', 'addresses']]);
});

test('a Kontoauszug: SOL and EURC reconciled, the fee on it, the airdrop left out', async () => {
	const out = await generate(parseRequest(body, { today: '2026-11-06' }), deps);
	const [ka] = out.summary.kontoauszuege;
	const sol = ka.assets.find((/** @type {any} */ a) => a.asset === 'SOL');
	const token = ka.assets.find((/** @type {any} */ a) => a.asset === 'EURC');
	// 2 received, 0.1 sent and its fee of 0.000005
	assert.deepEqual([sol.opening, sol.closing, sol.reconciled], ['0', '1.899995', true]);
	assert.deepEqual([token.opening, token.closing, token.reconciled], ['0', '25', true]);
	assert.deepEqual(ka.assets.map((/** @type {any} */ a) => a.asset).sort(), ['EURC', 'SOL']);
	assert.ok(out.statements[0].pdf);
	assert.ok(node.calls.length > 0);
});

test('a mint named in tokens is on it, by its mint and kept as written', async () => {
	const req = parseRequest({ ...body, tokens: [` ${airdrop} `] }, { today: '2026-11-06' });
	assert.deepEqual(req.tokens, [airdrop]);
	const out = await generate(req, deps);
	const named = out.summary.kontoauszuege[0].assets.find((/** @type {any} */ a) => a.asset === airdrop);
	assert.deepEqual([named.opening, named.closing, named.reconciled], ['0', '10', true]);
});

test('another chain\'s address or an EVM contract as a token is refused before anything is asked', () => {
	for (const bad of ['wolkenfabrik.near', '0.0.700001', `0x${'ab'.repeat(20)}`])
		assert.throws(() => parseRequest({ ...body, addresses: [bad] }, { today: '2026-11-06' }), (e) => e instanceof RequestError);
	assert.throws(() => parseRequest({ ...body, tokens: [`0x${'ab'.repeat(20)}`] }, { today: '2026-11-06' }), /a mint address \(base58\)/);
	assert.throws(() => parseRequest({ ...body, chain: 'hedera', addresses: ['0.0.700001'], network: 'testnet', tokens: [airdrop] }, { today: '2026-11-06' }), /Ethereum, Base and Solana do/);
});
