// SPDX-License-Identifier: AGPL-3.0-or-later
// The example in the empty field for the own addresses follows the chosen chain: each chain's own address
// format, made up. The page runs from Vite's dev server in Chromium; every request off the page's own
// origin is refused and counted. Needs `npx playwright install chromium` once.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BLOCKS, LOCAL_BLOCKS } from '@eigenbeleg/pipeline/blocks';
import { KEYED_BLOCKS } from '@eigenbeleg/pipeline/keyed';
import { ADDRESS_EXAMPLES, addressExample } from '../src/address-example.js';

/** Every chain the page offers: the keyless ones, the wallet's export (Monero) and the keyed ones. */
const OFFERED = { ...BLOCKS, ...LOCAL_BLOCKS, ...KEYED_BLOCKS };

const BECH32 = '[02-9ac-hj-np-z]';
const BASE58 = '[1-9A-HJ-NP-Za-km-z]';
const EVM = /^0x[0-9a-f]{40}$/;
const F410 = /^f410f[a-z2-7]{39}$/;

/** The shape of each line of a chain's example: prefix, length and letters, written here a second time. */
const SHAPES = /** @type {Record<string, RegExp[]>} */ ({
	near: [/^[a-z0-9_-]{2,}\.near$/],
	'near/testnet': [/^[a-z0-9_-]{2,}\.testnet$/],
	akash: [new RegExp(`^akash1${BECH32}{38}$`)],
	nyx: [new RegExp(`^n1${BECH32}{38}$`)],
	filecoin: [/^f1[a-z2-7]{39}$/, F410],
	'filecoin-pay': [EVM, F410],
	aleph: [EVM],
	ethereum: [EVM],
	base: [EVM],
	bitcoin: [new RegExp(`^bc1q${BECH32}{38}$`)],
	doichain: [new RegExp(`^dc1q${BECH32}{38}$`)],
	hedera: [/^0\.0\.\d{1,10}$/],
	solana: [new RegExp(`^${BASE58}{32,44}$`)],
	monero: [new RegExp(`^4${BASE58}{94}$`)]
});

/** @param {string} chain @param {string} network */
const shapeOf = (chain, network) => SHAPES[`${chain}/${network}`] ?? SHAPES[chain];

/** @param {string} example @param {string} chain @param {string} network */
function assertShape(example, chain, network) {
	const lines = example.split('\n');
	const shape = shapeOf(chain, network);
	assert.ok(shape, `${chain}: the test knows its shape`);
	assert.equal(lines.length, shape.length, `${chain}/${network}: ${example}`);
	lines.forEach((line, i) => assert.match(line, shape[i], `${chain}/${network}`));
}

test('every chain on offer has an example in its own address format, made up', () => {
	assert.deepEqual(Object.keys(ADDRESS_EXAMPLES).sort(), Object.keys(OFFERED).sort(), 'one example per chain on offer, none for a chain that is not');
	/** @type {Map<string, string>} */
	const seen = new Map();
	for (const [chain, block] of Object.entries(OFFERED)) {
		for (const network of block.networks) {
			const example = addressExample(chain, network);
			assertShape(example, chain, network);
			// The field takes up to ten addresses, one per line: an example is at most its three rows.
			assert.ok(example.split('\n').length <= 3, chain);
			// Recognisably made up: the word "example" (with a 1 where the letters have no l), the page's own
			// made-up company, or a repeating pattern.
			for (const line of example.split('\n')) assert.match(line, /example|Examp1e|wolkenfabrik|(1234abcd){5}|9{9}/, `${chain}: ${line}`);
			seen.set(`${chain}/${network}`, example);
		}
	}
	// A NEAR name stands under NEAR only.
	for (const [key, example] of seen) if (!key.startsWith('near/')) assert.doesNotMatch(example, /\.near|\.testnet/, key);
	assert.notEqual(seen.get('near/mainnet'), seen.get('near/testnet'));
	// Filecoin Pay: the two spellings its note names, 0x… and f410f…, one per line.
	assert.match(/** @type {string} */ (seen.get('filecoin-pay/mainnet')), /^0x[0-9a-f]{40}\nf410f[a-z2-7]{39}$/);
	// A format with a checksum: the example does not pass it, so it is nobody's address.
	for (const chain of ['akash', 'nyx', 'filecoin', 'bitcoin', 'doichain'])
		for (const line of addressExample(chain, 'mainnet').split('\n')) assert.equal(OFFERED[chain].isAddress(line), false, `${chain}: ${line}`);
	assert.equal(BLOCKS['filecoin-pay'].isAddress(/** @type {string} */ (addressExample('filecoin-pay').split('\n')[1])), false);
	// A chain the page does not know: no example, rather than another chain's.
	assert.equal(addressExample('nope', 'mainnet'), '');
	assert.equal(addressExample('constructor'), '');
	// A network without a spelling of its own: the chain's.
	assert.equal(addressExample('near', 'nope'), addressExample('near', 'mainnet'));
});

test('the field shows the chosen chain\'s example: by the select, by a chain link, in both languages', async (t) => {
	let chromium;
	try {
		({ chromium } = await import('playwright'));
	} catch {
		t.skip('playwright is not installed (npm ci installs it; then npx playwright install chromium)');
		return;
	}
	const browser = await chromium.launch().catch((/** @type {Error} */ e) => {
		t.skip(`no Chromium for Playwright (npx playwright install chromium): ${e.message.split('\n')[0]}`);
		return null;
	});
	if (!browser) return;
	const { createServer } = await import('vite');
	const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { port: 0, host: '127.0.0.1' } });
	try {
		await server.listen();
		const origin = /** @type {string} */ (server.resolvedUrls?.local[0]).replace(/\/$/, '');
		const context = await browser.newContext();
		const page = await context.newPage();
		/** @type {string[]} */
		const outside = [];
		await page.route('**/*', (route) => {
			if (route.request().url().startsWith(origin)) return route.continue();
			outside.push(route.request().url());
			return route.abort();
		});
		/** @type {string[]} */
		const errors = [];
		page.on('pageerror', (e) => errors.push(String(e)));
		const select = page.locator('#chain');
		const network = page.locator('#network');
		const box = page.locator('#addresses');
		const shown = async () => (await box.getAttribute('placeholder')) ?? '';

		// The app, no chain named: each chain in the select brings its own example.
		await page.goto(`${origin}/?lang=de#erstellen`);
		await box.waitFor();
		const chains = await select.locator('option').evaluateAll((os) => os.map((o) => /** @type {HTMLOptionElement} */ (o).value));
		assert.deepEqual([...chains].sort(), Object.keys(OFFERED).sort());
		/** @type {string[]} */
		const examples = [];
		for (const chain of chains) {
			await select.selectOption(chain);
			const net = await network.inputValue();
			const example = await shown();
			assert.equal(example, addressExample(chain, net), chain);
			assertShape(example, chain, net);
			examples.push(example);
		}
		// It changes with the chain: only the chains that share one format (0x…) share an example.
		assert.equal(new Set(examples).size, chains.length - 2, 'Aleph, Ethereum and Base share the 0x… example');

		// The network, where it writes its addresses differently.
		await select.selectOption('near');
		assert.equal(await shown(), 'wolkenfabrik.near');
		await network.selectOption('testnet');
		assert.equal(await shown(), 'wolkenfabrik.testnet');

		// A link that names the chain: Filecoin Pay's example, not NEAR's; the same in English.
		for (const lang of ['de', 'en']) {
			await page.goto(`${origin}/?lang=${lang}&chain=filecoin-pay#erstellen`);
			await box.waitFor();
			assert.equal(await select.inputValue(), 'filecoin-pay');
			assert.equal(await shown(), addressExample('filecoin-pay', 'mainnet'), lang);
			assertShape(await shown(), 'filecoin-pay', 'mainnet');
		}
		// Switching the language in place keeps it.
		await page.locator('.lang a[data-to="de"]').click();
		assert.equal(await shown(), addressExample('filecoin-pay', 'mainnet'));

		// A device that remembers a chain and network: their example, with nothing typed for them.
		await page.evaluate(() => localStorage.setItem('accounts', JSON.stringify({ chain: 'near', network: 'testnet', lists: { 'near/testnet': '' } })));
		await page.goto(`${origin}/?lang=de#erstellen`);
		await box.waitFor();
		assert.equal(await network.inputValue(), 'testnet');
		assert.equal(await shown(), 'wolkenfabrik.testnet');

		assert.deepEqual(outside, [], 'nothing was asked of a chain or a rate source');
		assert.deepEqual(errors, []);
		await context.close();
	} finally {
		await browser.close();
		await server.close();
	}
});
