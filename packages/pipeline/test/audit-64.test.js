// SPDX-License-Identifier: AGPL-3.0-or-later
// The audit of what the documents say was paid (#64): defects found, each
// held by a test. A recorded NEAR day of a public protocol account
// (relay.aurora, test/fixtures), fixed rates and a fixed clock; the payer is
// made up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { fixedRates } from '@le-space/eigenbeleg';

import { generate, parseRequest } from '../src/index.js';
import { recordedNear } from '../../../apps/agent/src/recorded.js';

const raw = JSON.parse(readFileSync(new URL('./fixtures/relay-aurora-2026-11-01.json', import.meta.url), 'utf8'));
const NOW = Date.parse('2026-11-06T12:00:00Z');
const payer = { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' };

/** @param {import('@le-space/eigenbeleg').Rates} rates @param {Record<string, unknown>} [over] */
async function nearDay(rates, over = {}) {
	const req = parseRequest(
		{ chain: 'near', network: 'mainnet', addresses: ['relay.aurora'], period: { from: '2026-11-01', to: '2026-11-01' }, format: 'json', document: 'beide', includeKinds: ['fee', 'storage'], payer, ...over },
		{ today: '2026-11-06' }
	);
	return generate(req, { fetch: recordedNear(raw, { now: NOW }), rates, now: () => new Date(NOW) });
}

/** The CSV's lines as cells (no quoted semicolons in this fixture). @param {string} csv */
const cells = (csv) => csv.replace(/^\uFEFF/, '').split('\r\n').filter(Boolean).map((l) => l.split(';'));

test('with the day\'s rate: every fee asked for is on the Eigenbeleg, and value = amount × rate', async () => {
	const out = await nearDay(fixedRates({ NEAR: '2.5' }));
	assert.equal(out.summary.positions, 25);
	assert.deepEqual(out.summary.unvalued, []);
	const [, ...rows] = cells(/** @type {string} */ (out.csv));
	for (const r of rows.filter((x) => x[8] === 'Gebühr')) {
		const amount = Number(r[12].replace(',', '.'));
		const value = Number(r[14].replace(',', '.'));
		assert.ok(Math.abs(amount * 2.5 - value) < 1e-8, `${r[12]} × 2,5 = ${r[14]}`);
	}
	// The statement's fees and the Eigenbelege's total are the same payments.
	assert.equal(out.summary.kontoauszuege[0].assets[0].monthly.fees.eur, '0.04710467');
	assert.equal(out.summary.totalEur, '0.05');
});

test('no rate for the day: a payment asked for is not silently dropped as an "unknown token"', async () => {
	// No source had NEAR on that day (a CoinGecko and Kraken outage, say).
	const out = await nearDay(fixedRates({}));
	assert.equal(out.summary.positions, 0);
	// The summary names every payment that was asked for and got no value, so the page and the API can say so.
	assert.equal(out.summary.unvalued.length, 25);
	assert.deepEqual(Object.keys(out.summary.unvalued[0]).sort(), ['amount', 'asset', 'date', 'hash', 'kind']);
	assert.deepEqual([out.summary.unvalued[0].asset, out.summary.unvalued[0].date], ['NEAR', '2026-11-01']);
	// The statement says how many of its bookings have no value.
	assert.equal(out.summary.kontoauszuege[0].assets[0].unvalued, 25);
	// NEAR is no unknown token: the reason says that the day had no rate, and that the payment is to be added.
	const why = new Set(cells(/** @type {string} */ (out.csv)).slice(1).map((r) => r[19]).filter(Boolean));
	assert.deepEqual([...why], ['kein Kurs für NEAR am 2026-11-01 (keine Kursquelle hatte den Tag) – nicht auf dem Eigenbeleg, bitte nachtragen']);
	const en = await nearDay(fixedRates({}), { documentLanguage: 'en' });
	const whyEn = new Set(cells(/** @type {string} */ (en.csv)).slice(1).map((r) => r[19]).filter(Boolean));
	assert.deepEqual([...whyEn], ['no rate for NEAR on 2026-11-01 (no rate source had the day) – not on the receipt, please add it']);
});

test('Bitcoin and Doichain: a bech32 address written in capitals (as in a QR code) reads the same movements', async () => {
	const { btcTx, fakeBitcoinAddress, fakeEsplora } = await import('@le-space/chains/testing/bitcoin');
	const own = fakeBitcoinAddress('own');
	const customer = fakeBitcoinAddress('a customer', 'p2pkh');
	assert.match(own, /^bc1/);
	const api = fakeEsplora({ txs: [btcTx('customer pays', 100, [[customer, 300_000]], [[own, 200_000], [customer, 99_000]])] });
	const rates = fixedRates({ BTC: '50000' });
	const run = (/** @type {string} */ address) =>
		generate(
			parseRequest({ chain: 'bitcoin', addresses: [address], period: { from: '2026-05-01', to: '2026-06-30' }, format: 'json', document: 'kontoauszug', payer }, { today: '2026-11-06' }),
			{ fetch: api.fetch, endpoints: { bitcoin: { api: api.url } }, rates, now: () => new Date('2026-11-06T10:00:00Z') }
		);
	const lower = (await run(own)).summary.kontoauszuege[0];
	const upper = (await run(own.toUpperCase())).summary.kontoauszuege[0];
	assert.deepEqual([lower.assets[0].opening, lower.assets[0].closing], ['0', '0.002']);
	// One spelling: the account as the source names it, the same opening, the same received payment.
	assert.deepEqual(upper, lower);
	// Doichain's bech32 (dc1…) the same; a base58 address keeps its case, which is part of it.
	const { BLOCKS } = await import('../src/index.js');
	assert.equal(BLOCKS.doichain.canonical?.('DC1QEXAMPLE'), 'dc1qexample');
	assert.equal(BLOCKS.bitcoin.canonical?.(customer), customer);
});
