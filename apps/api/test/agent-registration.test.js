import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { readAgent } from '@eigenbeleg/ens';
import { createApp } from '../src/app.js';
import { CATEGORIES, IDENTITY_REGISTRY, REGISTRATION_PATH, REGISTRATION_TYPE, TAGS, ensip25Key, interopAddress, parseRegistrations } from '../src/agent-registration.js';
import { createEnsCard, expectedRecords } from '../src/ens-card.js';

/** @param {import('express').Express} app */
async function serve(app) {
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	const { port } = /** @type {any} */ (server.address());
	return { base: `http://127.0.0.1:${port}`, close: () => server.close() };
}

const MAINNET = `eip155:1:${IDENTITY_REGISTRY}`;
const info = {
	mode: 'x402',
	scheme: 'exact',
	accepts: [
		{ network: 'hedera:mainnet', name: 'Hedera', asset: 'USDC (HTS token 0.0.456858)', price: '$0.05', payTo: '0.0.1111' },
		{ network: 'near:mainnet', name: 'NEAR', asset: 'USDC (NEP-141)', price: '$0.05', payTo: 'wolkenfabrik.near' }
	]
};

test('ERC8004_REGISTRATIONS: registry as CAIP-10 and the agentId; anything else stops the start', () => {
	assert.deepEqual(parseRegistrations(undefined), []);
	assert.deepEqual(parseRegistrations(` ${MAINNET}:42 , eip155:8453:${IDENTITY_REGISTRY}:0`), [
		{ agentId: 42, agentRegistry: MAINNET },
		{ agentId: 0, agentRegistry: `eip155:8453:${IDENTITY_REGISTRY}` }
	]);
	for (const bad of [`${MAINNET}`, `${MAINNET}:-1`, `${MAINNET}:01`, 'eip155:1:0x1234:5', `solana:1:${IDENTITY_REGISTRY}:5`, `${MAINNET}:99999999999999999999`]) assert.throws(() => parseRegistrations(bad), /ERC8004_REGISTRATIONS/, bad);
});

test('ENSIP-25: the registry as ERC-7930 address in the record\'s key, as the ENSIP\'s own example', () => {
	assert.equal(interopAddress(MAINNET), '0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432');
	assert.equal(ensip25Key({ agentId: 167, agentRegistry: MAINNET }), 'agent-registration[0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432][167]');
	// Base, chain id 8453 = 0x2105: two bytes of chain reference.
	assert.equal(interopAddress(`eip155:8453:${IDENTITY_REGISTRY}`), '0x00010000022105148004a169fb4a3325136eb29fa0ceb6d2e539a432');
	assert.throws(() => interopAddress('near:mainnet:x'), /not an EVM registry/);
});

test(`GET ${REGISTRATION_PATH}: the ERC-8004 file, made from the instance's settings`, async () => {
	const ens = createEnsCard({ name: 'books.example.eth', network: 'mainnet', expected: {}, read: /** @type {any} */ (async () => ({})) });
	const registrations = [{ agentId: 42, agentRegistry: MAINNET }];
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info }, ens, registrations, marketUrl: 'https://market.example.org/a/books', deps: {}, log: () => {}, web: null, source: 'https://github.com/example/books', publicUrl: 'https://books.example.org' }));
	try {
		const r = await globalThis.fetch(base + REGISTRATION_PATH);
		assert.equal(r.status, 200);
		assert.equal(r.headers.get('access-control-allow-origin'), '*');
		assert.match(r.headers.get('cache-control') ?? '', /public, max-age=3600/);
		const file = await r.json();
		assert.equal(file.type, REGISTRATION_TYPE);
		assert.equal(file.name, 'Eigenbeleg');
		assert.equal(file.image, 'https://books.example.org/ui/icons/icon-512.png');
		assert.equal(file.x402Support, true);
		assert.equal(file.active, true);
		assert.deepEqual(file.registrations, registrations);
		assert.deepEqual(file.supportedTrust, ['reputation'], 'feedback in the Reputation Registry, no validator');
		assert.deepEqual(file.tags, TAGS);
		assert.deepEqual(file.categories, CATEGORIES);
		assert.deepEqual(
			file.services.map((/** @type {any} */ s) => [s.name, s.endpoint]),
			[
				['web', 'https://books.example.org/ui/'],
				['llms.txt', 'https://books.example.org/llms.txt'],
				['OpenAPI', 'https://books.example.org/openapi.json'],
				['x402', 'https://books.example.org/eigenbeleg'],
				['ENS', 'books.example.eth'],
				['NEAR AI Agent Market', 'https://market.example.org/a/books'],
				['email', 'eigenbeleg@le-space.de'],
				['source', 'https://github.com/example/books']
			]
		);
		// The networks named are the paywall's, nothing prepared; what is kept; the free web app. What a directory
		// shows is not where the test phase is told: /llms.txt, which the description points to, and every answer are.
		assert.match(file.description, /USDC on Hedera, NEAR\./);
		assert.doesNotMatch(file.description, /Base|Ethereum|Filecoin|USDFC/);
		assert.match(file.description, /for a business \(§ 14 BGB\)/);
		assert.match(file.description, /A request's body is used for its answer only, never stored or logged\./);
		assert.doesNotMatch(file.description, /Test phase|pilot|may contain errors|German/);
		assert.match(file.description, /read https:\/\/books\.example\.org\/llms\.txt first: it has the terms and the notes to pass on to the person\./);
		assert.match(file.description, /free web app at https:\/\/books\.example\.org\/ui\/, which computes in their browser/);
		assert.ok(!JSON.stringify(file).includes('0.0.1111') && !JSON.stringify(file).includes('wolkenfabrik.near'), 'no account: the 402 and the ENS name state those');
		// GET / and llms.txt point to it, with the entry once registered.
		const root = await (await globalThis.fetch(base + '/', { headers: { accept: 'application/json' } })).json();
		assert.deepEqual(root.registration, { erc8004: REGISTRATION_PATH, registrations });
		const llms = await (await globalThis.fetch(base + '/llms.txt')).text();
		assert.ok(llms.includes(`For agent registries: GET https://books.example.org${REGISTRATION_PATH}, the agent's ERC-8004 registration file (registered as agent 42 in ${MAINNET}).`));
		assert.ok(llms.includes('The same documents as a job on the NEAR AI Agent Market: https://market.example.org/a/books (hired and paid there, under the market\'s terms).'));
		// For x402 catalogues: the paid route.
		const x402 = await globalThis.fetch(base + '/.well-known/x402');
		assert.equal(x402.status, 200);
		assert.equal(x402.headers.get('access-control-allow-origin'), '*');
		assert.deepEqual(await x402.json(), { version: 1, resources: ['https://books.example.org/eigenbeleg'] });
		assert.ok(llms.includes('For x402 catalogues: GET https://books.example.org/.well-known/x402.'));
	} finally {
		close();
	}
});

test('the file without a paywall, a name on Sepolia or a registration: no x402, no ENS service, no entries', async () => {
	const ens = createEnsCard({ name: 'books.example.eth', network: 'sepolia', expected: {}, read: /** @type {any} */ (async () => ({})) });
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, ens, deps: {}, log: () => {}, web: null }));
	try {
		const file = await (await globalThis.fetch(base + REGISTRATION_PATH)).json();
		assert.equal(file.x402Support, false);
		assert.deepEqual(file.registrations, []);
		assert.deepEqual(file.services.map((/** @type {any} */ s) => s.name), ['web', 'llms.txt', 'OpenAPI', 'email', 'source']);
		assert.equal((await globalThis.fetch(base + '/.well-known/x402')).status, 404, 'no paid route without an x402 paywall');
		assert.doesNotMatch(await (await globalThis.fetch(base + '/llms.txt')).text(), /as a job on the NEAR AI Agent Market/);
		assert.equal(file.image, `${base}/ui/icons/icon-512.png`, 'the origin of the request without PUBLIC_URL');
		const llms = await (await globalThis.fetch(base + '/llms.txt')).text();
		assert.match(llms, /the agent's ERC-8004 registration file\.\n/);
	} finally {
		close();
	}
});

test('a name on mainnet is also the profile and the ENS side of each ERC-8004 entry; a test name is neither', () => {
	const offers = [{ network: 'near:mainnet', asset: 'USDC (NEP-141)', payTo: 'wolkenfabrik.near' }];
	const registrations = [{ agentId: 7, agentRegistry: MAINNET }];
	const main = expectedRecords({ publicUrl: 'https://books.example.org/', offers, route: 'main', registrations });
	assert.equal(main.avatar, 'https://books.example.org/ui/icons/icon-512.png');
	assert.equal(main.header, 'https://books.example.org/ui/social/ens-header.png');
	assert.equal(main['agent-registration[0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432][7]'], '1');
	const test = expectedRecords({ publicUrl: 'https://books.example.org/', offers: [{ network: 'hedera:testnet', asset: 'USDC', payTo: '0.0.1234' }], registrations });
	assert.ok(!('avatar' in test) && !Object.keys(test).some((k) => k.startsWith('agent-registration[')));
});

test('readAgent reads the further records it is given, and the card asks for every expected one', async () => {
	const asked = /** @type {string[]} */ ([]);
	const records = /** @type {Record<string, string>} */ ({ description: 'd', avatar: 'https://books.example.org/a.png', 'x402-accepts': 'near:mainnet/USDC', 'x402-pay-to[near:mainnet]': 'wolkenfabrik.near' });
	const client = { getEnsAddress: async () => null, getEnsText: async (/** @type {{ key: string }} */ { key }) => (asked.push(key), records[key] ?? null) };
	const a = await readAgent('books.example.eth', { network: 'mainnet', client, extra: ['avatar', 'header', 'description', 'x402-pay-to[near:mainnet]'] });
	assert.equal(a.records.avatar, 'https://books.example.org/a.png');
	assert.ok(!('header' in a.records));
	assert.equal(asked.filter((k) => k === 'description').length, 1, 'a fixed key is not asked twice');
	assert.equal(asked.filter((k) => k === 'x402-pay-to[near:mainnet]').length, 1, 'the accounts come from x402-accepts');
	let extra = /** @type {string[] | undefined} */ (undefined);
	const card = createEnsCard({ name: 'books.example.eth', network: 'mainnet', expected: { avatar: 'x', header: 'y' }, read: /** @type {any} */ (async (/** @type {string} */ _n, /** @type {any} */ o) => ((extra = o.extra), { records: {} })) });
	await card.read();
	assert.deepEqual(extra, ['avatar', 'header']);
});

test('the page points agents to the registration file and the ENS name, in both languages', async () => {
	const html = await readFile(new URL('../../web/index.html', import.meta.url), 'utf8');
	assert.ok(html.includes(`curl https://eigenbeleg.le-space.de${REGISTRATION_PATH}`));
	assert.match(html, /data-i18n="agentsRegistries">[^<]*ERC-8004[^<]*eigenbeleg\.eth/);
	const { TEXTS } = await import('../../web/src/i18n.js');
	for (const lang of /** @type {const} */ (['de', 'en'])) assert.match(TEXTS[lang].agentsRegistries, /ERC-8004.*eigenbeleg\.eth/);
});

test('the description names USDFC on Filecoin apart from USDC', async () => {
	const { agentRegistration } = await import('../src/agent-registration.js');
	const file = agentRegistration({ base: 'https://books.example.org', payment: { mode: 'x402', accepts: [{ name: 'Hedera', network: 'hedera:mainnet', asset: 'USDC (HTS token 0.0.456858)' }, { name: 'Base', network: 'eip155:8453', asset: 'USDC (ERC-20, EIP-3009)' }, { name: 'Filecoin', network: 'eip155:314', asset: 'USDFC (FEVM ERC-20, EIP-3009)' }] }, email: 'eigenbeleg@example.org', source: 'https://github.com/example/books' });
	assert.match(file.description, /Paid per request with x402: USDC on Hedera, Base, and USDFC on Filecoin\./);
});
