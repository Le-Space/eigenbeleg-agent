// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { KEYS, agentRecords, compareRecords, ensAppUrl, ensName, parseAccepts, readAgent, verifiedName } from '../src/index.js';

const SELLER = {
	description: 'Bookkeeping for agents',
	url: 'https://books.example.org',
	endpoint: 'https://books.example.org/testnet',
	context: 'Read https://books.example.org/llms.txt first.',
	accepts: [
		{ network: 'hedera:testnet', asset: 'HBAR', payTo: '0.0.1234' },
		{ network: 'hedera:testnet', asset: 'USDC', payTo: '0.0.1234' }
	]
};

/** A client that answers from a map of text records. */
const fake = (/** @type {Record<string, string>} */ records, address = null) => ({
	asked: /** @type {string[]} */ ([]),
	async getEnsText(/** @type {{ name: string, key: string }} */ { key }) {
		this.asked.push(key);
		return records[key] ?? null;
	},
	async getEnsAddress() {
		return address;
	}
});

test('agentRecords: the records a seller publishes, one pay-to per network', () => {
	assert.deepEqual(agentRecords(SELLER), {
		description: 'Bookkeeping for agents',
		url: 'https://books.example.org',
		'agent-context': 'Read https://books.example.org/llms.txt first.',
		'agent-endpoint[x402]': 'https://books.example.org/testnet',
		'x402-accepts': 'hedera:testnet/HBAR hedera:testnet/USDC',
		'x402-pay-to[hedera:testnet]': '0.0.1234'
	});
});

test('parseAccepts: in order, junk left out', () => {
	assert.deepEqual(parseAccepts('hedera:testnet/hbar, eip155:8453/USDC nonsense <script>'), [
		{ network: 'hedera:testnet', asset: 'HBAR' },
		{ network: 'eip155:8453', asset: 'USDC' }
	]);
	assert.deepEqual(parseAccepts(null), []);
});

test('readAgent: from the name alone to endpoint, accounts and what it takes', async () => {
	const client = fake(agentRecords(SELLER));
	const a = await readAgent('Books.Example.eth', { client });
	assert.equal(a.name, 'books.example.eth');
	assert.equal(a.endpoint, 'https://books.example.org/testnet');
	assert.deepEqual(a.payTo, { 'hedera:testnet': '0.0.1234' });
	assert.deepEqual(a.accepts, [{ network: 'hedera:testnet', asset: 'HBAR' }, { network: 'hedera:testnet', asset: 'USDC' }]);
	assert.equal(a.records[KEYS.payTo('hedera:testnet')], '0.0.1234');
	assert.ok(client.asked.includes('x402-pay-to[hedera:testnet]'));
});

test('readAgent: a name without records has no endpoint and takes nothing', async () => {
	const a = await readAgent('empty.eth', { client: fake({}) });
	assert.equal(a.endpoint, null);
	assert.deepEqual(a.accepts, []);
	assert.deepEqual(a.payTo, {});
});

test('readAgent: an endpoint that is no http URL is none; a network without account is not accepted', async () => {
	const a = await readAgent('odd.eth', { client: fake({ 'agent-endpoint[x402]': 'javascript:alert(1)', 'x402-accepts': 'hedera:testnet/HBAR' }) });
	assert.equal(a.endpoint, null);
	assert.deepEqual(a.accepts, []);
});

test('readAgent: an RPC error names the name, never the RPC URL', async () => {
	const client = { getEnsText: async () => { throw new Error('HTTP request failed. URL: https://rpc.example/v2/SECRET'); }, getEnsAddress: async () => null };
	await assert.rejects(readAgent('books.eth', { client }), (/** @type {Error} */ e) => /books\.eth could not be read/.test(e.message) && !e.message.includes('SECRET'));
});

test('readAgent: an RPC that never answers fails after the deadline, it does not hang', async () => {
	const client = { getEnsText: () => new Promise(() => {}), getEnsAddress: () => new Promise(() => {}) };
	const t = Date.now();
	await assert.rejects(readAgent('books.eth', { client: /** @type {any} */ (client), timeoutMs: 50 }), /books\.eth could not be read on sepolia \(no answer from the RPC/);
	assert.ok(Date.now() - t < 2000);
});

test('ensName: normal form; no dot, or not a name, is refused', () => {
	assert.equal(ensName(' Books.ETH '), 'books.eth');
	assert.throws(() => ensName('books'), /no dot/);
	assert.throws(() => ensName('a b.eth'), /not an ENS name/);
});

test('verifiedName: the reverse record counts only when the name resolves back', async () => {
	const address = '0x00000000000000000000000000000000000000Aa';
	const client = (/** @type {string | null} */ name, /** @type {string | null} */ back) => ({ getEnsName: async () => name, getEnsAddress: async () => back });
	assert.equal(await verifiedName(address, { client: client('buyer.eth', address.toLowerCase()) }), 'buyer.eth');
	assert.equal(await verifiedName(address, { client: client('buyer.eth', '0x00000000000000000000000000000000000000bb') }), null);
	assert.equal(await verifiedName(address, { client: client(null, null) }), null);
	assert.equal(await verifiedName('0.0.1234', { client: client('buyer.eth', address) }), null);
});

test('compareRecords: what is missing or different', () => {
	const expected = agentRecords(SELLER);
	assert.equal(compareRecords(expected, expected).ok, true);
	const c = compareRecords(expected, { ...expected, 'x402-pay-to[hedera:testnet]': '0.0.9' });
	assert.equal(c.ok, false);
	assert.deepEqual(c.rows.filter((r) => !r.ok).map((r) => r.key), ['x402-pay-to[hedera:testnet]']);
});

test('ensAppUrl', () => {
	assert.equal(ensAppUrl('books.eth', 'sepolia'), 'https://sepolia.app.ens.domains/books.eth');
	assert.equal(ensAppUrl('books.eth', 'mainnet'), 'https://app.ens.domains/books.eth');
});
