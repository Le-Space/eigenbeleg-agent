// SPDX-License-Identifier: AGPL-3.0-or-later
// Monero as a building block (#148): a wallet's monthly Kontoauszug from its
// own export, never from a source asked by the address. Both exports (GUI and
// CLI), a transfer still in the pool left out, an outgoing fee as a booking of
// its own, a month boundary, and the check against the wallet's running
// balance. Every address, hash, amount, note and rate is made up
// (@le-space/chains/testing/monero).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MONERO_ADDRESS, SAMPLE_TRANSFERS, cliExport, fakeMoneroHash, guiExport } from '@le-space/chains/testing/monero';

import { BLOCKS, LOCAL_BLOCKS, RequestError, blocksFor, checkBlock, dataSources, describeBlocks, generate, parseRequest } from '../src/index.js';

const CLI = cliExport(SAMPLE_TRANSFERS);
const GUI = guiExport(SAMPLE_TRANSFERS);
/** Made-up rate: 200 EUR per XMR on every day. */
const rates = { rateFor: async (/** @type {string} */ asset, /** @type {string} */ date) => (asset === 'XMR' ? { rate: '200', source: `Testkurs ${date}`, date } : null) };
/** Nothing may be fetched: the export is all there is. */
const fetch = /** @type {typeof globalThis.fetch} */ (async (/** @type {any} */ url) => assert.fail(`fetched ${url}`));
// The web UI's and the CLI's blocks: Monero is served there only.
const blocks = blocksFor({ local: true });
const deps = { fetch, rates, blocks, now: () => new Date('2025-07-02T10:00:00Z') };
/** @param {string} month @param {string} history @param {any} [over] */
const body = (month, history, over = {}) => ({
	chain: 'monero',
	addresses: [MONERO_ADDRESS],
	histories: { [MONERO_ADDRESS]: history },
	period: { month },
	format: 'json',
	document: 'kontoauszug',
	payer: { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' },
	...over
});
const local = { today: '2025-07-02', blocks };

test('the block: XMR from the wallet’s export, the statement only, no host of its own; the web UI and the CLI only', async () => {
	assert.ok(!Object.hasOwn(BLOCKS, 'monero') && !Object.hasOwn(blocksFor(), 'monero'), 'the API does not list it');
	assert.equal(Object.keys(blocks).at(-1), 'monero');
	const [b] = describeBlocks({ monero: LOCAL_BLOCKS.monero });
	assert.deepEqual([b.chain, b.networks, b.assets, b.kinds, b.documents, b.input], ['monero', ['mainnet'], ['XMR'], [], ['kontoauszug'], 'export']);
	assert.ok(LOCAL_BLOCKS.monero.isAddress(MONERO_ADDRESS));
	assert.ok(!LOCAL_BLOCKS.monero.isAddress('wolkenfabrik.near'));
	assert.deepEqual(dataSources().filter((s) => s.chain === 'monero'), []);
	// The check reads a made-up export; it asks nobody.
	const check = await checkBlock('monero', { fetch, blocks });
	assert.equal(check.ok, true, String(check.error));
});

test('the API takes no export: only the web UI and the CLI, where the file stays (#149)', () => {
	assert.throws(() => parseRequest(body('2025-05', CLI), { today: '2025-07-02', blocks: blocksFor() }), (e) => e instanceof RequestError && /web UI or with the CLI/.test(e.message));
	assert.throws(() => parseRequest(body('2025-05', ''), local), /export .* is missing/);
	assert.throws(() => parseRequest(body('2025-05', CLI, { histories: undefined }), local), /histories/);
	assert.throws(() => parseRequest(body('2025-05', CLI, { document: 'eigenbelege' }), local), /kontoauszug only/);
	// Another chain takes no export.
	assert.throws(() => parseRequest({ ...body('2025-05', CLI), chain: 'near', addresses: ['wolkenfabrik.near'] }, local), /no export is taken/);
	// The export is no part of what is said about the request.
	const req = parseRequest(body('2025-05', CLI), local);
	assert.equal(req.histories?.[MONERO_ADDRESS], CLI);
});

test('the CLI export: May’s statement, the payment out and its fee, balances from the wallet, reconciled', async () => {
	const out = await generate(parseRequest(body('2025-05', CLI), local), deps);
	const [ka] = out.summary.kontoauszuege;
	assert.equal(ka.method, 'wallet');
	assert.deepEqual(ka.assets.map((/** @type {any} */ a) => [a.asset, a.opening, a.closing, a.reconciled]), [['XMR', '3.7', '2.999939', true]]);
	assert.equal(out.summary.eigenbelege.length, 0);
	// The PDF's words (the export named as the source, the check against the wallet): @le-space/eigenbeleg's tests.
	const pdf = new TextDecoder('latin1').decode(out.statements[0].pdf);
	assert.match(pdf, /Kontoauszug KA-2025-05-01/, 'the title in the metadata');
	assert.ok(out.csv && out.csv.length > 0);
});

test('a month boundary: the last second of April is April’s; the pool and an incoming fee are not booked', async () => {
	const april = await generate(parseRequest(body('2025-04', CLI), local), deps, { preview: true });
	assert.deepEqual(april.summary.kontoauszuege[0].assets.map((/** @type {any} */ a) => [a.opening, a.closing]), [['2.5', '3.7']]);
	const june = await generate(parseRequest(body('2025-06', CLI), local), deps, { preview: true });
	// The mined block only; the transfer still in the pool is left out.
	assert.deepEqual(june.summary.kontoauszuege[0].assets.map((/** @type {any} */ a) => [a.opening, a.closing, a.reconciled]), [['2.999939', '3.599939', true]]);
});

test('where the wallet counts more than its rows, the statement says so', async () => {
	// Made up: the wallet's balance after June's block is 0.05 XMR higher than the rows give.
	const off = cliExport(SAMPLE_TRANSFERS.map((t) => (t.hash === fakeMoneroHash('e') ? { ...t, running: '3.649939' } : t)));
	const out = await generate(parseRequest(body('2025-06', off), local), deps);
	const [a] = out.summary.kontoauszuege[0].assets;
	// The bookings give 3.599939; the wallet's 3.649939 does not meet them, and the statement shows the difference.
	assert.deepEqual([a.closing, a.reconciled], ['3.599939', false]);
});

test('the GUI export: the same month, the balances summed and said so', async () => {
	const out = await generate(parseRequest(body('2025-05', GUI), local), deps);
	const [ka] = out.summary.kontoauszuege;
	assert.equal(ka.method, 'sum');
	assert.deepEqual(ka.assets.map((/** @type {any} */ a) => [a.opening, a.closing]), [['3.7', '2.999939']]);
});

test('a file that is no Monero export is refused with what is expected', async () => {
	await assert.rejects(generate(parseRequest(body('2025-05', 'date;amount\n1;2'), local), deps), /Not a Monero export/);
});
